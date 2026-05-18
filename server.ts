import express from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import ytdl from '@distube/ytdl-core';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegStatic from 'ffmpeg-static';
import { createServer as createViteServer } from 'vite';
import rateLimit from 'express-rate-limit';
import { SpeechClient } from '@google-cloud/speech';
import dotenv from 'dotenv';
import cors from 'cors';

dotenv.config();

// Configuration du chemin static de ffmpeg pour ytdl-core / fluent-ffmpeg
if (ffmpegStatic) {
  ffmpeg.setFfmpegPath(ffmpegStatic);
}

async function startServer() {
  const app = express();
  const PORT = process.env.PORT || 3000;
  const CACHE_FILE = path.join(process.cwd(), 'data', 'transcriptions.json');

  app.use(express.json());
  app.use(cors());

  // 1. Initialisation de l'API Google Cloud Speech-to-Text
  let speechClient: SpeechClient | null = null;
  try {
    // Il se basera automatiquement sur la variable GOOGLE_APPLICATION_CREDENTIALS configurée dans .env
    speechClient = new SpeechClient();
  } catch (error) {
    console.warn("L'initialisation SpeechClient a échoué. Assurez-vous d'avoir GOOGLE_APPLICATION_CREDENTIALS ou de ne pas utiliser la transcription réelle.");
  }

  // Création du répertoire et du fichier de cache si manquants
  if (!fs.existsSync(path.dirname(CACHE_FILE))) {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
  }
  if (!fs.existsSync(CACHE_FILE)) {
    fs.writeFileSync(CACHE_FILE, JSON.stringify({}));
  }

  const getCache = async () => {
    try {
      const data = await fs.promises.readFile(CACHE_FILE, 'utf8');
      return JSON.parse(data);
    } catch (err) {
      return {};
    }
  };

  const setCache = async (videoId: string, transcript: string) => {
    const cache = await getCache();
    cache[videoId] = transcript;
    await fs.promises.writeFile(CACHE_FILE, JSON.stringify(cache, null, 2));
  };

  // 2. Limitation de débit (Rate Limit) : 5 requêtes/min max
  const transcribeLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 5,
    message: { success: false, error: "Trop de requêtes, veuillez réessayer plus tard (Max 5/minute)." }
  });

  // 3. API - Endpoint de transcription
  app.post('/api/transcribe', transcribeLimiter, async (req, res) => {
    
    // Fallback error if Google SDK isn't present
    if (!speechClient) {
      return res.status(500).json({ success: false, error: "API Google non configurée sur le serveur." });
    }

    const { url } = req.body;

    if (!url) {
      return res.status(400).json({ success: false, error: "L'URL est requise dans le payload JSON." });
    }

    // Validation d'URL sommaire
    if (!url.includes('youtube.com/watch?v=') && !url.includes('youtu.be/')) {
      return res.status(400).json({ 
        success: false, 
        error: "URL invalide. Doit contenir youtube.com/watch?v= ou youtu.be/" 
      });
    }

    try {
      let videoId = '';
      try {
        videoId = ytdl.getURLVideoID(url);
      } catch (err) {
        return res.status(400).json({ success: false, error: "Impossible d'extraire l'ID vidéo." });
      }

      // Check Cache
      const cache = await getCache();
      if (cache[videoId]) {
        console.log(`Cache hit for ${videoId}`);
        return res.json({ success: true, transcript: cache[videoId], cached: true });
      }

      console.log(`Début du téléchargement pour la vidéo : ${videoId}`);
      const fullAudioPath = path.join(os.tmpdir(), `${videoId}.flac`);
      
      const startTime = Date.now();

      // Download + Extract with fluent-ffmpeg
      await new Promise((resolve, reject) => {
        const audioStream = ytdl(url, { filter: 'audioonly', quality: 'highestaudio' });
        
        audioStream.on('error', (err) => {
          if (err.message.includes('Private')) return reject(new Error('Vidéo privée ou indisponible'));
          reject(err);
        });

        ffmpeg(audioStream)
          .audioChannels(1)
          .audioFrequency(16000)
          .format('flac')
          .save(fullAudioPath)
          .on('end', resolve)
          .on('error', (err) => reject(new Error(`Erreur extraction audio: ${err.message}`)));
      });

      const fileStats = await fs.promises.stat(fullAudioPath);
      const fileSizeMB = fileStats.size / (1024 * 1024);
      console.log(`Extraction terminée. Taille du fichier : ${fileSizeMB.toFixed(2)} Mo`);

      // Extraire l'échantillon de 30 secondes pour détecter la langue (si nécessaire)
      const sampleAudioPath = path.join(os.tmpdir(), `${videoId}_30s.flac`);
      await new Promise((resolve, reject) => {
        ffmpeg(fullAudioPath)
          .duration(30)
          .format('flac')
          .save(sampleAudioPath)
          .on('end', resolve)
          .on('error', reject);
      });

      const sampleBytes = await fs.promises.readFile(sampleAudioPath);
      const defaultLanguage = process.env.DEFAULT_LANGUAGE || 'fr-FR';
      
      console.log("Détection automatique de la langue avec échantillon de 30s...");
      
      // Configuration Speech-to-Text
      const [sampleResponse] = await speechClient.recognize({
        config: {
          encoding: 'FLAC',
          sampleRateHertz: 16000,
          languageCode: defaultLanguage,
          alternativeLanguageCodes: ['en-US', 'es-ES', 'de-DE', 'it-IT', 'pt-BR'],
          model: 'video',
          enableAutomaticPunctuation: true
        },
        audio: { content: sampleBytes.toString('base64') }
      });

      let detectedLang = defaultLanguage;
      if (sampleResponse.results && sampleResponse.results.length > 0) {
        if (sampleResponse.results[0].languageCode) {
          detectedLang = sampleResponse.results[0].languageCode;
        }
      }
      console.log(`Langue détectée ou utilisée par défaut : ${detectedLang}`);

      const fullBytes = await fs.promises.readFile(fullAudioPath);
      let finalTranscript = '';

      const baseConfig = {
        encoding: 'FLAC' as const,
        sampleRateHertz: 16000,
        languageCode: detectedLang,
        model: 'video',
        enableAutomaticPunctuation: true
      };

      // Choix mode synchrone ou asynchrone (longRunning) basé sur la taille. > 10Mo.
      // NOTE: longRunningRecognize inline limite base64, idéalement les fichiers GCS >10Mo
      if (fileSizeMB > 10) {
        console.log("Fichier > 10 Mo. Utilisation de longRunningRecognize (Polling)...");
        
        try {
          const [operation] = await speechClient.longRunningRecognize({
            config: baseConfig,
            audio: { content: fullBytes.toString('base64') }
          });

          console.log("Opération lancée, en attente de la complétion...");
          const [longResponse] = await operation.promise();
          
          if (longResponse.results) {
            finalTranscript = longResponse.results
                .map((r: any) => r.alternatives?.[0]?.transcript)
                .filter(Boolean)
                .join(' ');
          }
        } catch (error: any) {
          if (error?.message?.includes('Google Cloud Storage')) {
            throw new Error("Le fichier est trop volumineux pour l'API sans Bucket Cloud Storage.");
          }
          throw error;
        }
      } else {
        console.log("Fichier < 10 Mo. Utilisation de recognize synchrone...");
        const [response] = await speechClient.recognize({
          config: baseConfig,
          audio: { content: fullBytes.toString('base64') }
        });

        if (response.results) {
          finalTranscript = response.results
              .map((r: any) => r.alternatives?.[0]?.transcript)
              .filter(Boolean)
              .join(' ');
        }
      }

      if (!finalTranscript) {
        throw new Error("L'API a retourné un résultat vide.");
      }

      const durationMs = Date.now() - startTime;

      // Nettoyage fichiers temporaires
      fs.promises.unlink(fullAudioPath).catch(console.error);
      fs.promises.unlink(sampleAudioPath).catch(console.error);

      // On simule une validation réussie dans notre payload de cache
      await setCache(videoId, finalTranscript);

      res.json({ 
        success: true, 
        transcript: finalTranscript, 
        duration: Math.round(durationMs / 1000), 
        cached: false 
      });

    } catch (error: any) {
      console.error("Erreur détaillée de transcription:", error);
      let errorMessage = "Erreur interne du serveur lors de la transcription.";
      
      if (error.message) {
        if (error.message.includes('quota')) errorMessage = "Quota API Google Cloud dépassé.";
        else if (error.message.includes('Bucket')) errorMessage = error.message;
        else errorMessage = "Erreur (extraction ou transcode): " + error.message;
      }

      res.status(500).json({ success: false, error: errorMessage });
    }
  });

  // 4. Vite Middleware (SPA React) et service statique pour la production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Backend Server running at http://localhost:${PORT}`);
  });
}

startServer();
