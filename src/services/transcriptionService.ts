/**
 * Servizio principale per la trascrizione delle visite mediche
 * Orchestra il flusso completo: audio → trascrizione → elaborazione
 */

import type { PatientInfo } from "../types";
import { ElevenLabsService } from "./elevenLabsService";
import { OpenAIService } from "./openAIService";
import { JobManager } from "./jobManager";

export class TranscriptionService {
  private elevenLabsService: ElevenLabsService;
  private openAIService: OpenAIService;
  private jobManager: JobManager;

  constructor(
    elevenLabsApiKey: string,
    openAIApiKey: string,
    jobManager: JobManager
  ) {
    this.elevenLabsService = new ElevenLabsService(elevenLabsApiKey);
    this.openAIService = new OpenAIService(openAIApiKey);
    this.jobManager = jobManager;
  }

  /**
   * Avvia il processo di trascrizione (solo Eleven Labs, asincrono)
   */
  async startTranscription(
    audioBuffer: Buffer,
    fileName: string,
    patientInfo?: PatientInfo,
    visitDate?: string,
    doctorId?: string
  ): Promise<string> {
    // Valida il formato audio
    if (!this.elevenLabsService.validateAudioFile(fileName)) {
      throw new Error(
        "Unsupported audio format. Supported: mp3, wav, m4a, flac, ogg, webm"
      );
    }

    // Crea il job
    const jobId = await this.jobManager.createJob(patientInfo);

    // Salva il file audio
    await this.jobManager.saveAudioFile(jobId, audioBuffer, fileName);

    // Avvia solo la trascrizione in background
    this.processTranscriptionOnly(jobId, audioBuffer, fileName).catch(
      (error) => {
        console.error(`[TranscriptionService] Job ${jobId} failed:`, error);
        this.jobManager.updateJobStatus(
          jobId,
          "failed",
          error instanceof Error ? error.message : "Unknown error"
        );
      }
    );

    return jobId;
  }

  /**
   * Processa solo la trascrizione in background (Eleven Labs)
   */
  private async processTranscriptionOnly(
    jobId: string,
    audioBuffer: Buffer,
    fileName: string
  ) {
    try {
      console.log(
        `[TranscriptionService] Starting transcription for job ${jobId}`
      );

      // Trascrizione con Eleven Labs
      const transcriptionResult = await this.elevenLabsService.transcribeAudio(
        audioBuffer,
        fileName
      );

      if (!transcriptionResult.text) {
        throw new Error("Empty transcription received from Eleven Labs");
      }

      console.log(
        `[TranscriptionService] Transcription completed: ${transcriptionResult.text.length} characters`
      );

      // Salva la trascrizione raw su file
      await this.jobManager.saveRawTranscription(
        jobId,
        transcriptionResult.text,
        {
          confidence: transcriptionResult.confidence,
          duration: transcriptionResult.duration,
        }
      );

      // Aggiorna lo stato a completato
      await this.jobManager.updateJobStatus(jobId, "completed");

      console.log(
        `[TranscriptionService] Job ${jobId} transcription completed successfully`
      );
    } catch (error) {
      console.error(
        `[TranscriptionService] Job ${jobId} transcription error:`,
        error
      );
      throw error;
    }
  }

  /**
   * Annota una trascrizione esistente con OpenAI
   * Se già annotata, ritorna il risultato esistente
   */
  async annotateTranscription(
    jobId: string,
    patientInfo?: PatientInfo,
    visitDate?: string
  ) {
    try {
      console.log(
        `[TranscriptionService] Starting annotation for job ${jobId}`
      );

      // Verifica che il job esista in memoria
      const job = this.jobManager.getJob(jobId);
      if (job) {
        // Verifica che la trascrizione sia completata
        if (job.status === "processing") {
          throw new Error("Transcription still in progress. Please wait.");
        }

        if (job.status === "failed") {
          throw new Error(
            `Transcription failed: ${job.error || "Unknown error"}`
          );
        }

        // Controlla se l'annotazione esiste già in memoria
        if (job.result) {
          console.log(
            `[TranscriptionService] Annotation already exists in memory for job ${jobId}`
          );
          return job.result;
        }
      }

      // Controlla se esiste già un risultato salvato su file
      const existingResult = await this.jobManager.getJobResultFromFile(jobId);
      if (existingResult) {
        console.log(
          `[TranscriptionService] Annotation already exists on disk for job ${jobId}`
        );
        return existingResult;
      }

      // Recupera la trascrizione raw
      const rawTranscription = await this.getRawTranscription(jobId);
      if (!rawTranscription) {
        throw new Error("Raw transcription not found");
      }

      console.log(
        `[TranscriptionService] Processing annotation with OpenAI for job ${jobId} (${rawTranscription.length} chars)...`
      );

      // Elabora con OpenAI (usa patientInfo dal job se non fornito)
      const processedResult = await this.openAIService.processTranscription(
        rawTranscription,
        patientInfo || job?.patientInfo,
        visitDate
      );

      console.log(
        `[TranscriptionService] OpenAI processing completed for job ${jobId}, saving result...`
      );

      await this.jobManager.saveJobResult(jobId, processedResult);

      console.log(
        `[TranscriptionService] Annotation completed and saved for job ${jobId}`
      );

      return processedResult;
    } catch (error) {
      console.error(
        `[TranscriptionService] Job ${jobId} annotation error:`,
        error
      );
      console.error(
        `[TranscriptionService] Error stack:`,
        error instanceof Error ? error.stack : "No stack trace"
      );
      throw error;
    }
  }

  /**
   * Ottieni lo stato di un job
   */
  getJobStatus(jobId: string) {
    const job = this.jobManager.getJob(jobId);
    if (!job) {
      return null;
    }

    return {
      jobId: job.jobId,
      status: job.status,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      result: job.result,
      error: job.error,
    };
  }

  /**
   * Ottieni il file della trascrizione (risultato finale JSON)
   */
  async getTranscriptionFile(jobId: string): Promise<Buffer | null> {
    return await this.jobManager.getTranscriptionFile(jobId);
  }

  /**
   * Ottieni la trascrizione raw (testo grezzo da Eleven Labs)
   */
  async getRawTranscription(jobId: string): Promise<string | null> {
    return await this.jobManager.getRawTranscription(jobId);
  }

  /**
   * Ottieni la lista di tutti i job
   */
  listAllJobs() {
    const jobs = this.jobManager.getAllJobs();

    // Ritorna una versione semplificata per l'API
    return jobs.map((job) => ({
      jobId: job.jobId,
      status: job.status,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      hasResult: !!job.result,
      patientInfo: job.patientInfo,
    }));
  }

  /**
   * Ottieni statistiche del servizio
   */
  getServiceStats() {
    return this.jobManager.getStats();
  }
}
