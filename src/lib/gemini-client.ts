import { GoogleGenAI } from '@google/genai';

function readCleanGeminiApiKey(): string {
  const raw = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY' || raw.includes('SUA_CHAVE')) {
    return '';
  }
  return raw;
}

export function isGeminiConfigured(): boolean {
  return readCleanGeminiApiKey().length > 0;
}

export function createGeminiClient(): GoogleGenAI | null {
  const apiKey = readCleanGeminiApiKey();
  if (!apiKey) return null;

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}
