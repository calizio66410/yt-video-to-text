/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Youtube, Copy, Loader2, CheckCircle2, AlertCircle, FileText } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export default function App() {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [stats, setStats] = useState<{ duration?: number, cached?: boolean } | null>(null);

  const handleTranscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;

    setLoading(true);
    setTranscript('');
    setError('');
    setStats(null);
    setCopied(false);

    try {
      const response = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() })
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Erreur lors de la transcription');
      }

      setTranscript(data.transcript);
      setStats({ duration: data.duration, cached: data.cached });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const copyToClipboard = async () => {
    if (!transcript) return;
    try {
      await navigator.clipboard.writeText(transcript);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      alert("Impossible de copier le texte");
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col font-sans text-gray-900">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 px-6 py-4 flex items-center shadow-sm">
        <Youtube className="text-red-600 h-8 w-8 mr-3" />
        <h1 className="text-xl font-bold tracking-tight">YouTube Transcriber</h1>
      </header>

      {/* Main Content */}
      <main className="flex-grow w-full max-w-4xl mx-auto px-4 py-8 sm:py-12 flex flex-col gap-8">
        
        {/* Input Section */}
        <section className="bg-white p-6 sm:p-8 rounded-2xl shadow-sm border border-gray-100 transition-all">
          <div className="mb-6">
            <h2 className="text-2xl font-semibold mb-2">Transcrire une vidéo</h2>
            <p className="text-gray-500">
              Collez l'URL de la vidéo YouTube ci-dessous. Le système extraira l'audio,
              détectera la langue et génèrera la transcription complète.
            </p>
          </div>

          <form onSubmit={handleTranscribe} className="flex flex-col sm:flex-row gap-4">
            <div className="relative flex-grow">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Youtube className="h-5 w-5 text-gray-400" />
              </div>
              <input
                type="text"
                placeholder="https://www.youtube.com/watch?v=..."
                className="block w-full pl-10 pr-3 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-colors"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={loading}
              />
            </div>
            <button
              type="submit"
              disabled={loading || !url}
              className="inline-flex items-center justify-center px-6 py-3 border border-transparent font-medium rounded-xl text-white bg-red-600 hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? (
                <>
                  <Loader2 className="animate-spin -ml-1 mr-2 h-5 w-5" />
                  Traitement...
                </>
              ) : (
                'Transcrire'
              )}
            </button>
          </form>

          <AnimatePresence>
            {error && (
              <motion.div 
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="mt-6 p-4 bg-red-50 rounded-xl border border-red-200 flex items-start text-red-800"
              >
                <AlertCircle className="h-5 w-5 mr-3 shrink-0 mt-0.5" />
                <span>{error}</span>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* Results Section */}
        <AnimatePresence>
          {loading && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-col items-center justify-center py-12 text-gray-500"
            >
              <Loader2 className="animate-spin h-10 w-10 text-red-500 mb-4" />
              <p className="font-medium">Extraction et transcription en cours...</p>
              <p className="text-sm text-gray-400 mt-2 text-center max-w-sm">
                Cette opération peut prendre jusqu'à plusieurs minutes selon la taille de la vidéo.
              </p>
            </motion.div>
          )}

          {transcript && !loading && (
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
                <div className="flex items-center text-gray-700 font-medium">
                  <FileText className="w-5 h-5 mr-2 text-gray-500" />
                  Résultat de la transcription
                </div>
                
                <div className="flex items-center gap-4">
                  {stats && (
                    <span className="text-xs font-mono text-gray-400 bg-gray-100 px-3 py-1 rounded-full">
                      {stats.cached ? 'Récupéré du cache' : `Traité en ${stats.duration}s`}
                    </span>
                  )}
                  <button
                    onClick={copyToClipboard}
                    className="inline-flex items-center px-4 py-2 text-sm font-medium rounded-lg text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500 transition-colors"
                  >
                    {copied ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 mr-2 text-green-500" />
                        Copié !
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4 mr-2" />
                        Copier
                      </>
                    )}
                  </button>
                </div>
              </div>
              
              <div className="p-6 h-[400px] overflow-y-auto bg-white">
                <p className="whitespace-pre-wrap leading-relaxed text-gray-700">
                  {transcript}
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

      </main>
    </div>
  );
}
