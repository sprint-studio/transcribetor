/**
 * Servizio per l'elaborazione delle trascrizioni con OpenAI GPT
 */

import type { MedicalTranscriptionOutput, PatientInfo } from "../types";

export class OpenAIService {
  private apiKey: string;
  private model = "gpt-4o"; // Modello ottimizzato per analisi mediche

  constructor(apiKey: string) {
    if (!apiKey) {
      throw new Error("OpenAI API key is required");
    }
    this.apiKey = apiKey;
  }

  /**
   * Elabora la trascrizione grezza e genera note strutturate
   */
  async processTranscription(
    rawTranscription: string,
    patientInfo?: PatientInfo,
    visitDate?: string
  ): Promise<MedicalTranscriptionOutput> {
    try {
      console.log("[OpenAI] Starting transcription processing");

      const systemPrompt = this.buildSystemPrompt();
      const userPrompt = this.buildUserPrompt(
        rawTranscription,
        patientInfo,
        visitDate
      );

      const response = await fetch(
        "https://api.openai.com/v1/chat/completions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({
            model: this.model,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
            temperature: 0.3, // Bassa temperatura per maggiore coerenza
            response_format: { type: "json_object" },
          }),
        }
      );

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`OpenAI API error: ${response.status} - ${errorText}`);
      }

      const result = (await response.json()) as {
        choices?: Array<{
          message?: {
            content?: string;
          };
        }>;
      };
      const content = result.choices?.[0]?.message?.content;

      if (!content) {
        throw new Error("No content received from OpenAI");
      }

      const parsedOutput = JSON.parse(content);

      console.log("[OpenAI] Processing completed successfully");

      return this.formatOutput(
        parsedOutput,
        rawTranscription,
        patientInfo,
        visitDate
      );
    } catch (error) {
      console.error("[OpenAI] Processing error:", error);
      throw new Error(
        `Failed to process transcription: ${
          error instanceof Error ? error.message : "Unknown error"
        }`
      );
    }
  }

  /**
   * Costruisce il prompt di sistema per GPT
   */
  private buildSystemPrompt(): string {
    return `Sei un assistente medico specializzato nell'analisi di visite mediche tra Medico di Medicina Generale (MMG) e pazienti.

Il tuo compito è analizzare la trascrizione di una visita medica e produrre due tipi di note:

1. **Note Cliniche per il Medico**: Informazioni tecniche, diagnosi, terapie, con terminologia medica appropriata
2. **Note per il Paziente**: Spiegazioni semplici e chiare, comprensibili da un paziente senza formazione medica

IMPORTANTE:
- Mantieni un tono professionale ma empatico
- Usa terminologia medica corretta nelle note del medico
- Usa linguaggio semplice e chiaro nelle note del paziente
- Identifica sintomi, diagnosi e terapie in modo accurato
- Se ci sono prescrizioni, elencale chiaramente
- Se servono esami diagnostici, specificali
- Evidenzia eventuali follow-up necessari
- Segnala qualsiasi avvertenza importante

Rispondi SEMPRE in formato JSON valido con la seguente struttura:
{
  "doctorNotes": {
    "summary": "sintesi clinica della visita",
    "symptoms": ["sintomo1", "sintomo2"],
    "diagnosis": "diagnosi o ipotesi diagnostica",
    "therapy": ["terapia1", "terapia2"],
    "requestedExams": ["esame1", "esame2"],
    "followUp": "indicazioni per follow-up",
    "clinicalNotes": "note cliniche aggiuntive"
  },
  "patientNotes": {
    "conditionExplanation": "spiegazione semplice della condizione",
    "therapyInstructions": ["istruzione1", "istruzione2"],
    "recommendations": ["raccomandazione1", "raccomandazione2"],
    "nextVisit": "quando tornare",
    "warnings": ["avvertenza1", "avvertenza2"]
  }
}`;
  }

  /**
   * Costruisce il prompt utente con la trascrizione e le informazioni del paziente
   */
  private buildUserPrompt(
    rawTranscription: string,
    patientInfo?: PatientInfo,
    visitDate?: string
  ): string {
    let prompt = "Analizza la seguente trascrizione di una visita medica:\n\n";

    // Aggiungi informazioni paziente se disponibili
    if (patientInfo) {
      prompt += "## INFORMAZIONI PAZIENTE\n";
      if (patientInfo.firstName || patientInfo.lastName) {
        prompt += `Nome: ${patientInfo.firstName || ""} ${
          patientInfo.lastName || ""
        }\n`;
      }
      if (patientInfo.age) {
        prompt += `Età: ${patientInfo.age} anni\n`;
      }
      if (patientInfo.gender) {
        prompt += `Sesso: ${
          patientInfo.gender === "M"
            ? "Maschio"
            : patientInfo.gender === "F"
            ? "Femmina"
            : "Altro"
        }\n`;
      }
      if (patientInfo.fiscalCode) {
        prompt += `Codice Fiscale: ${patientInfo.fiscalCode}\n`;
      }
      if (patientInfo.additionalNotes) {
        prompt += `Note: ${patientInfo.additionalNotes}\n`;
      }
      prompt += "\n";
    }

    if (visitDate) {
      prompt += `Data visita: ${visitDate}\n\n`;
    }

    prompt += "## TRASCRIZIONE VISITA\n";
    prompt += rawTranscription;
    prompt += "\n\n";
    prompt += "Genera le note strutturate in formato JSON come specificato.";

    return prompt;
  }

  /**
   * Formatta l'output finale con tutti i metadati
   */
  private formatOutput(
    parsedOutput: any,
    rawTranscription: string,
    patientInfo?: PatientInfo,
    visitDate?: string
  ): MedicalTranscriptionOutput {
    return {
      rawTranscription,
      doctorNotes: {
        summary: parsedOutput.doctorNotes?.summary || "",
        symptoms: parsedOutput.doctorNotes?.symptoms || [],
        diagnosis: parsedOutput.doctorNotes?.diagnosis,
        therapy: parsedOutput.doctorNotes?.therapy || [],
        requestedExams: parsedOutput.doctorNotes?.requestedExams || [],
        followUp: parsedOutput.doctorNotes?.followUp,
        clinicalNotes: parsedOutput.doctorNotes?.clinicalNotes,
      },
      patientNotes: {
        conditionExplanation:
          parsedOutput.patientNotes?.conditionExplanation || "",
        therapyInstructions:
          parsedOutput.patientNotes?.therapyInstructions || [],
        recommendations: parsedOutput.patientNotes?.recommendations || [],
        nextVisit: parsedOutput.patientNotes?.nextVisit,
        warnings: parsedOutput.patientNotes?.warnings || [],
      },
      metadata: {
        visitDateTime: visitDate || new Date().toISOString(),
        patientInfo,
      },
    };
  }
}
