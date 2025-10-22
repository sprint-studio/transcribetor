/**
 * Gestore dei job di trascrizione
 * Mantiene lo stato dei job e gestisce l'archiviazione dei file
 */

import type {
  TranscriptionJob,
  JobStatus,
  MedicalTranscriptionOutput,
  PatientInfo,
} from "../types";
import { mkdir, writeFile, readFile, exists } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export class JobManager {
  private jobs: Map<string, TranscriptionJob> = new Map();
  private storageDir: string;

  constructor(storageDir = "./storage") {
    this.storageDir = storageDir;
    this.initializeStorage();
  }

  /**
   * Inizializza le directory di storage
   */
  private async initializeStorage() {
    try {
      await mkdir(join(this.storageDir, "audio"), { recursive: true });
      await mkdir(join(this.storageDir, "transcriptions"), { recursive: true });
      await mkdir(join(this.storageDir, "results"), { recursive: true });
      console.log("[JobManager] Storage directories initialized");
    } catch (error) {
      console.error("[JobManager] Failed to initialize storage:", error);
    }
  }

  /**
   * Crea un nuovo job di trascrizione
   */
  async createJob(patientInfo?: PatientInfo): Promise<string> {
    const jobId = randomUUID();
    const now = new Date().toISOString();

    const job: TranscriptionJob = {
      jobId,
      status: "processing",
      createdAt: now,
      updatedAt: now,
      patientInfo,
    };

    this.jobs.set(jobId, job);
    console.log(`[JobManager] Job created: ${jobId}`);

    return jobId;
  }

  /**
   * Ottieni un job per ID
   */
  getJob(jobId: string): TranscriptionJob | undefined {
    return this.jobs.get(jobId);
  }

  /**
   * Aggiorna lo stato di un job
   */
  updateJobStatus(jobId: string, status: JobStatus, error?: string) {
    const job = this.jobs.get(jobId);
    if (!job) {
      throw new Error(`Job not found: ${jobId}`);
    }

    job.status = status;
    job.updatedAt = new Date().toISOString();

    if (error) {
      job.error = error;
    }

    this.jobs.set(jobId, job);
    console.log(`[JobManager] Job ${jobId} status updated to: ${status}`);
  }

  /**
   * Salva il risultato della trascrizione
   */
  async saveJobResult(jobId: string, result: MedicalTranscriptionOutput) {
    const resultPath = join(this.storageDir, "results", `${jobId}.json`);

    const job = this.jobs.get(jobId);
    if (job) {
      job.result = result;
      job.status = "completed";
      job.updatedAt = new Date().toISOString();
      job.transcriptionFilePath = resultPath;
      this.jobs.set(jobId, job);
    }

    // Salva il risultato su file
    await writeFile(resultPath, JSON.stringify(result, null, 2), "utf-8");

    console.log(`[JobManager] Job ${jobId} result saved`);
  }

  /**
   * Salva il file audio originale
   */
  async saveAudioFile(
    jobId: string,
    audioBuffer: Buffer,
    fileName: string
  ): Promise<string> {
    const ext = fileName.split(".").pop() || "audio";
    const audioPath = join(this.storageDir, "audio", `${jobId}.${ext}`);

    await writeFile(audioPath, audioBuffer);

    const job = this.jobs.get(jobId);
    if (job) {
      job.audioFilePath = audioPath;
      this.jobs.set(jobId, job);
    }

    console.log(`[JobManager] Audio file saved for job ${jobId}`);
    return audioPath;
  }

  /**
   * Salva la trascrizione raw (testo grezzo da Eleven Labs)
   */
  async saveRawTranscription(
    jobId: string,
    rawText: string,
    metadata?: {
      confidence?: number;
      duration?: number;
    }
  ): Promise<string> {
    const transcriptionPath = join(
      this.storageDir,
      "transcriptions",
      `${jobId}.txt`
    );

    // Salva il testo con metadati in formato leggibile
    let content = rawText;

    if (metadata) {
      const metadataHeader = [
        "=".repeat(80),
        "RAW TRANSCRIPTION METADATA",
        "=".repeat(80),
        `Job ID: ${jobId}`,
        `Timestamp: ${new Date().toISOString()}`,
        metadata.confidence !== undefined
          ? `Confidence: ${(metadata.confidence * 100).toFixed(2)}%`
          : "",
        metadata.duration !== undefined
          ? `Duration: ${metadata.duration.toFixed(2)}s`
          : "",
        "=".repeat(80),
        "",
      ]
        .filter(Boolean)
        .join("\n");

      content = `${metadataHeader}\n${rawText}`;
    }

    await writeFile(transcriptionPath, content, "utf-8");

    console.log(`[JobManager] Raw transcription saved for job ${jobId}`);
    return transcriptionPath;
  }

  /**
   * Leggi la trascrizione raw (testo grezzo)
   */
  async getRawTranscription(jobId: string): Promise<string | null> {
    const rawPath = join(this.storageDir, "transcriptions", `${jobId}.txt`);

    try {
      const fileExists = await exists(rawPath);
      if (!fileExists) {
        return null;
      }

      const content = await readFile(rawPath, "utf-8");
      return content;
    } catch (error) {
      console.error(
        `[JobManager] Error reading raw transcription for job ${jobId}:`,
        error
      );
      return null;
    }
  }

  /**
   * Leggi il risultato dell'annotazione dal file JSON
   */
  async getJobResultFromFile(
    jobId: string
  ): Promise<MedicalTranscriptionOutput | null> {
    const resultPath = join(this.storageDir, "results", `${jobId}.json`);

    try {
      const fileExists = await exists(resultPath);
      if (!fileExists) {
        return null;
      }

      const content = await readFile(resultPath, "utf-8");
      const result = JSON.parse(content) as MedicalTranscriptionOutput;

      console.log(
        `[JobManager] Loaded existing result for job ${jobId} from disk`
      );

      return result;
    } catch (error) {
      console.error(
        `[JobManager] Error reading result file for job ${jobId}:`,
        error
      );
      return null;
    }
  }

  /**
   * Leggi il file di trascrizione (risultato finale JSON)
   */
  async getTranscriptionFile(jobId: string): Promise<Buffer | null> {
    const job = this.jobs.get(jobId);
    if (!job || !job.transcriptionFilePath) {
      return null;
    }

    try {
      const fileExists = await exists(job.transcriptionFilePath);
      if (!fileExists) {
        return null;
      }

      const content = await readFile(job.transcriptionFilePath);
      return Buffer.from(content);
    } catch (error) {
      console.error(
        `[JobManager] Error reading transcription file for job ${jobId}:`,
        error
      );
      return null;
    }
  }

  /**
   * Ottieni il file audio originale
   */
  async getAudioFile(jobId: string): Promise<Buffer | null> {
    const job = this.jobs.get(jobId);
    if (!job || !job.audioFilePath) {
      return null;
    }

    try {
      const fileExists = await exists(job.audioFilePath);
      if (!fileExists) {
        return null;
      }

      return await readFile(job.audioFilePath);
    } catch (error) {
      console.error(
        `[JobManager] Error reading audio file for job ${jobId}:`,
        error
      );
      return null;
    }
  }

  /**
   * Pulisci job vecchi (opzionale, per gestione memoria)
   */
  cleanupOldJobs(maxAgeHours = 24) {
    const now = Date.now();
    const maxAge = maxAgeHours * 60 * 60 * 1000;

    for (const [jobId, job] of this.jobs.entries()) {
      const jobAge = now - new Date(job.createdAt).getTime();

      if (
        jobAge > maxAge &&
        (job.status === "completed" || job.status === "failed")
      ) {
        this.jobs.delete(jobId);
        console.log(`[JobManager] Cleaned up old job: ${jobId}`);
      }
    }
  }

  /**
   * Ottieni la lista di tutti i job
   */
  getAllJobs(): TranscriptionJob[] {
    return Array.from(this.jobs.values());
  }

  /**
   * Ottieni statistiche sui job
   */
  getStats() {
    const stats = {
      total: this.jobs.size,
      processing: 0,
      completed: 0,
      failed: 0,
    };

    for (const job of this.jobs.values()) {
      stats[job.status]++;
    }

    return stats;
  }
}
