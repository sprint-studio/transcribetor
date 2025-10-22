/**
 * Servizio per l'integrazione con Eleven Labs Speech-to-Text API
 */

import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import type {
  SpeechToTextChunkResponseModel,
  SpeechToTextConvertResponse,
} from "@elevenlabs/elevenlabs-js/api";

export interface ElevenLabsTranscriptionResult {
  text: string;
  confidence?: number;
  duration?: number;
}

export class ElevenLabsService {
  private client: ElevenLabsClient;

  constructor(apiKey: string) {
    if (!apiKey) {
      throw new Error("Eleven Labs API key is required");
    }
    this.client = new ElevenLabsClient({
      apiKey,
    });
  }

  /**
   * Trascrivi un file audio usando Eleven Labs SDK
   */
  async transcribeAudio(
    audioBuffer: Buffer,
    audioFileName: string
  ): Promise<ElevenLabsTranscriptionResult> {
    try {
      console.log(`[ElevenLabs] Starting transcription for ${audioFileName}`);

      // Crea un oggetto File richiesto dall'SDK
      const audioFile = new File([audioBuffer], audioFileName, {
        type: this.getAudioMimeType(audioFileName),
      });

      // Chiamata all'SDK con parametri ottimizzati per italiano medico
      const transcription = (await this.client.speechToText.convert({
        file: audioFile,
        modelId: "scribe_v1",
        languageCode: "ita", // Italiano
        diarize: true, // Abilita speaker diarization (medico vs paziente)
        tagAudioEvents: true, // Tagga eventi audio (tosse, respiro, etc.)
      })) as SpeechToTextChunkResponseModel;

      console.log(`[ElevenLabs] Transcription completed successfully`);

      // Formatta la trascrizione raggruppando le parole per speaker
      const resultText = this.formatTranscriptionWithSpeakers(transcription);

      return {
        text: resultText,
        confidence: undefined, // Non sempre disponibile nella risposta
        duration: undefined, // Non sempre disponibile nella risposta
      };
    } catch (error) {
      console.error("[ElevenLabs] Transcription error:", error);

      // Gestione errori specifici dell'SDK
      if (error instanceof Error) {
        throw new Error(`Failed to transcribe audio: ${error.message}`);
      }

      throw new Error("Failed to transcribe audio: Unknown error");
    }
  }

  /**
   * Formatta la trascrizione raggruppando le parole per speaker
   */
  private formatTranscriptionWithSpeakers(
    transcription: SpeechToTextChunkResponseModel
  ): string {
    try {
      // Verifica se ci sono words con diarizzazione
      if (!transcription.words || transcription.words.length === 0) {
        // Fallback al testo semplice se non ci sono words
        return transcription.text || "";
      }

      // Raggruppa le words consecutive per speaker
      const lines: string[] = [];
      let currentSpeaker: string | undefined = undefined;
      let currentWords: string[] = [];

      for (const word of transcription.words) {
        const wordText = (word.text || "").trim();
        const speakerId = word.speakerId;

        // Ignora parole vuote
        if (!wordText) {
          continue;
        }

        // Nuova riga se cambia lo speaker
        if (speakerId !== currentSpeaker) {
          // Salva le parole precedenti
          if (currentWords.length > 0) {
            const speakerLabel = this.formatSpeakerLabel(currentSpeaker);
            lines.push(`${speakerLabel}: ${currentWords.join(" ")}`);
          }

          // Inizia nuovo gruppo
          currentSpeaker = speakerId;
          currentWords = [wordText];
        } else {
          // Stesso speaker, aggiungi parola
          currentWords.push(wordText);
        }
      }

      // Aggiungi l'ultimo gruppo
      if (currentWords.length > 0) {
        const speakerLabel = this.formatSpeakerLabel(currentSpeaker);
        lines.push(`${speakerLabel}: ${currentWords.join(" ")}`);
      }

      // Se non ci sono speaker identificati, ritorna il testo semplice
      if (lines.length === 0) {
        return transcription.text || "";
      }

      // Ritorna con doppio newline tra i blocchi per maggiore leggibilità
      return lines.join("\n\n");
    } catch (error) {
      console.error(
        "[ElevenLabs] Error formatting transcription with speakers:",
        error
      );
      // Fallback: ritorna il testo semplice
      return transcription.text || "";
    }
  }

  /**
   * Formatta l'etichetta dello speaker
   */
  private formatSpeakerLabel(speakerId?: string): string {
    if (!speakerId) {
      return "Speaker sconosciuto";
    }

    // Se il formato è numerico (es. "0", "1"), usa "Speaker 1", "Speaker 2"
    const numericMatch = speakerId.match(/^\d+$/);
    if (numericMatch) {
      const speakerNumber = parseInt(speakerId) + 1;

      // Etichetta più descrittiva per contesto medico
      if (speakerNumber === 1) {
        return "Medico";
      } else if (speakerNumber === 2) {
        return "Paziente";
      }

      return `Speaker ${speakerNumber}`;
    }

    // Altrimenti usa l'ID come etichetta
    return speakerId;
  }

  /**
   * Determina il MIME type basandosi sull'estensione del file
   */
  private getAudioMimeType(filename: string): string {
    const ext = filename.toLowerCase().split(".").pop();

    const mimeTypes: Record<string, string> = {
      mp3: "audio/mpeg",
      wav: "audio/wav",
      m4a: "audio/mp4",
      flac: "audio/flac",
      ogg: "audio/ogg",
      webm: "audio/webm",
    };

    return mimeTypes[ext || ""] || "audio/mpeg";
  }

  /**
   * Valida il formato del file audio
   */
  validateAudioFile(filename: string): boolean {
    const supportedFormats = ["mp3", "wav", "m4a", "flac", "ogg", "webm"];
    const ext = filename.toLowerCase().split(".").pop();
    return supportedFormats.includes(ext || "");
  }
}
