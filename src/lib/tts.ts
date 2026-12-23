import "server-only";
import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { GoogleGenAI, Modality } from "@google/genai";
import { env } from "@/lib/env";
import { TTS_VOICES } from "@/lib/voices";

export { TTS_VOICES };


const SAMPLE_RATE = 24_000;
export const MAX_TTS_CHARS = 700;

/** Text → speech from Gemini. Returns WAV bytes (raw PCM responses get a WAV header). */
export async function synthesizeSpeech(text: string, voice: string): Promise<Uint8Array> {
  const model = env.geminiTtsModel();
  const ai = new GoogleGenAI({ apiKey: env.geminiApiKey(), httpOptions: { apiVersion: "v1beta" } });
  const voiceName = TTS_VOICES[voice] ? voice : "Sulafat";
  // 3.8+ TTS models take `voice`; older preview TTS models take prebuiltVoiceConfig.
  const legacy = /^gemini-(2\.|3\.[0-7]\b|3\.1)/.test(model);
  const res = await ai.models.generateContent({
    model,
    contents: [{ role: "user", parts: [{ text: text.slice(0, MAX_TTS_CHARS) }] }],
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: { voiceConfig: legacy ? { prebuiltVoiceConfig: { voiceName } } : { voice: voiceName } },
    },
  });
  const data = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
  if (!data) throw new Error("The TTS model returned no audio");
  const audio = new Uint8Array(Buffer.from(data, "base64"));
  return isWav(audio) ? audio : pcmToWav(audio);
}

const isWav = (b: Uint8Array) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46; // "RIFF"

/** Wraps 24kHz mono 16-bit PCM in a WAV header. */
export function pcmToWav(pcm: Uint8Array, sampleRate = SAMPLE_RATE): Uint8Array {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.byteLength, 40);
  return new Uint8Array(Buffer.concat([header, Buffer.from(pcm)]));
}

/** WAV → OGG/Opus mono (the format WhatsApp shows as a voice note). */
export function wavToOggOpus(wav: Uint8Array): Promise<Uint8Array> {
  if (!ffmpegPath) return Promise.reject(new Error("ffmpeg binary not available"));
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath as string, [
      "-hide_banner", "-loglevel", "error",
      "-i", "pipe:0",
      "-ac", "1", "-ar", "48000",
      "-c:a", "libopus", "-b:a", "32k", "-application", "voip",
      "-f", "ogg", "pipe:1",
    ]);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    proc.stdout.on("data", (c: Buffer) => out.push(c));
    proc.stderr.on("data", (c: Buffer) => err.push(c));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0 && out.length) resolve(new Uint8Array(Buffer.concat(out)));
      else reject(new Error(`ffmpeg failed (${code}): ${Buffer.concat(err).toString().slice(0, 300)}`));
    });
    proc.stdin.on("error", () => {});
    proc.stdin.end(Buffer.from(wav));
  });
}

export async function synthesizeVoiceNote(text: string, voice: string): Promise<Uint8Array> {
  return wavToOggOpus(await synthesizeSpeech(text, voice));
}
