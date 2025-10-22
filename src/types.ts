/**
 * Tipi per il microservizio di trascrizione visite mediche
 */

export interface PatientInfo {
  /** ID univoco del paziente */
  patientId?: string;
  /** Nome del paziente */
  firstName?: string;
  /** Cognome del paziente */
  lastName?: string;
  /** Età del paziente */
  age?: number;
  /** Sesso del paziente */
  gender?: "M" | "F" | "Other";
  /** Codice fiscale */
  fiscalCode?: string;
  /** Note aggiuntive sul paziente */
  additionalNotes?: string;
}

export interface TranscriptionJobInput {
  /** File audio della visita */
  audioFile: File | Blob;
  /** Informazioni sul paziente */
  patientInfo?: PatientInfo;
  /** ID del medico che ha effettuato la visita */
  doctorId?: string;
  /** Data della visita */
  visitDate?: string;
  /** Tipo di visita */
  visitType?: string;
}

export type JobStatus = "processing" | "completed" | "failed";

export interface TranscriptionJob {
  /** ID univoco del job */
  jobId: string;
  /** Stato corrente del job */
  status: JobStatus;
  /** Data creazione job */
  createdAt: string;
  /** Data aggiornamento job */
  updatedAt: string;
  /** Informazioni paziente */
  patientInfo?: PatientInfo;
  /** Risultato della trascrizione (solo se completed) */
  result?: MedicalTranscriptionOutput;
  /** Messaggio di errore (solo se failed) */
  error?: string;
  /** Path del file audio originale */
  audioFilePath?: string;
  /** Path del file trascrizione */
  transcriptionFilePath?: string;
}

export interface MedicalTranscriptionOutput {
  /** Trascrizione grezza completa */
  rawTranscription: string;

  /** Note interne per il medico */
  doctorNotes: {
    /** Sintesi della visita */
    summary: string;
    /** Sintomi riportati dal paziente */
    symptoms: string[];
    /** Diagnosi o ipotesi diagnostiche */
    diagnosis?: string;
    /** Terapia prescritta */
    therapy?: string[];
    /** Esami richiesti */
    requestedExams?: string[];
    /** Follow-up necessario */
    followUp?: string;
    /** Note cliniche aggiuntive */
    clinicalNotes?: string;
  };

  /** Note per il paziente */
  patientNotes: {
    /** Spiegazione semplificata della condizione */
    conditionExplanation: string;
    /** Istruzioni terapeutiche in linguaggio semplice */
    therapyInstructions?: string[];
    /** Raccomandazioni per il paziente */
    recommendations?: string[];
    /** Quando tornare per controllo */
    nextVisit?: string;
    /** Avvertenze importanti */
    warnings?: string[];
  };

  /** Metadati */
  metadata: {
    /** Data e ora della visita */
    visitDateTime: string;
    /** Durata della visita in secondi */
    visitDuration?: number;
    /** Confidence score della trascrizione */
    transcriptionConfidence?: number;
    /** Informazioni sul paziente */
    patientInfo?: PatientInfo;
  };
}

export interface TranscriptionJobCreateResponse {
  /** ID del job creato */
  jobId: string;
  /** Messaggio di conferma */
  message: string;
  /** Tempo stimato di completamento in secondi */
  estimatedCompletionTime?: number;
}

export interface TranscriptionJobStatusResponse {
  /** ID del job */
  jobId: string;
  /** Stato corrente */
  status: JobStatus;
  /** Risultato (solo se completed) */
  result?: MedicalTranscriptionOutput;
  /** Messaggio di errore (solo se failed) */
  error?: string;
  /** Percentuale di completamento (0-100) */
  progress?: number;
  /** Messaggio descrittivo dello stato */
  message?: string;
}
