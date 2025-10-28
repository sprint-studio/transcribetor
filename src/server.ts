/**
 * Server HTTP per il microservizio di trascrizione visite mediche
 * Implementa 3 endpoints principali
 */

import type {
  PatientInfo,
  TranscriptionJobCreateResponse,
  TranscriptionJobStatusResponse,
} from "./types";
import { TranscriptionService } from "./services/transcriptionService";
import { JobManager } from "./services/jobManager";
import { readdir, stat, writeFile, readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// Configurazione
const PORT = process.env.PORT || 3000;
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

if (!ELEVENLABS_API_KEY) {
  throw new Error("ELEVENLABS_API_KEY environment variable is required");
}

if (!OPENAI_API_KEY) {
  throw new Error("OPENAI_API_KEY environment variable is required");
}

// Inizializza i servizi
const jobManager = new JobManager("./storage");
const transcriptionService = new TranscriptionService(
  ELEVENLABS_API_KEY,
  OPENAI_API_KEY,
  jobManager
);

// Assicurati che la directory shares esista
await mkdir("./storage/shares", { recursive: true });

// Helper per parsare JSON dal body
async function parseJsonBody(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

// Helper per creare risposte JSON
function jsonResponse(data: any, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}

// Helper per errori
function errorResponse(message: string, status = 400) {
  return jsonResponse({ error: message }, status);
}

// Helper per messaggi di stato
function getStatusMessage(status: string): string {
  switch (status) {
    case "processing":
      return "Transcription in progress...";
    case "completed":
      return "Transcription completed successfully";
    case "failed":
      return "Transcription failed";
    default:
      return "Unknown status";
  }
}

// Server principale
const server = Bun.serve({
  port: PORT,

  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    console.log(`[Server] ${method} ${path}`);

    // CORS preflight
    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }

    // ========================================
    // ENDPOINT 1: POST /transcribe
    // Riceve file audio e avvia SOLO trascrizione (Eleven Labs)
    // ========================================
    if (path === "/transcribe" && method === "POST") {
      try {
        const formData = await req.formData();

        // Estrai il file audio
        const audioFile = formData.get("audioFile");

        if (!audioFile || typeof audioFile === "string") {
          return errorResponse("audioFile is required and must be a file");
        }

        // Estrai informazioni paziente (opzionali)
        const patientInfoStr = formData.get("patientInfo")?.toString();
        let patientInfo: PatientInfo | undefined;

        if (patientInfoStr) {
          try {
            patientInfo = JSON.parse(patientInfoStr);
          } catch {
            return errorResponse("Invalid patientInfo JSON");
          }
        }

        // Altri parametri opzionali
        const visitDate = formData.get("visitDate")?.toString();
        const doctorId = formData.get("doctorId")?.toString();

        // Converti file in buffer
        const audioBuffer = Buffer.from(await audioFile.arrayBuffer());

        // Avvia solo la trascrizione (NO OpenAI)
        const jobId = await transcriptionService.startTranscription(
          audioBuffer,
          audioFile.name,
          patientInfo,
          visitDate,
          doctorId
        );

        const response: TranscriptionJobCreateResponse = {
          jobId,
          message: "Transcription started (Eleven Labs only)",
          estimatedCompletionTime: 60, // 1 minuto stimato
        };

        return jsonResponse(response, 202); // 202 Accepted
      } catch (error) {
        console.error("[Server] Error in /transcribe:", error);
        return errorResponse(
          error instanceof Error
            ? error.message
            : "Failed to start transcription",
          500
        );
      }
    }

    // ========================================
    // ENDPOINT 2: GET /transcribe/:jobId/status
    // Verifica stato della trascrizione
    // ========================================
    const statusMatch = path.match(/^\/transcribe\/([^\/]+)\/status$/);
    if (statusMatch && method === "GET") {
      try {
        const jobId = statusMatch[1];
        if (!jobId) {
          return errorResponse("Invalid job ID", 400);
        }

        const jobStatus = transcriptionService.getJobStatus(jobId);

        if (!jobStatus) {
          return errorResponse("Job not found", 404);
        }

        const response: TranscriptionJobStatusResponse = {
          jobId: jobStatus.jobId,
          status: jobStatus.status,
          message: getStatusMessage(jobStatus.status),
        };

        // Aggiungi errore se fallito
        if (jobStatus.status === "failed" && jobStatus.error) {
          response.error = jobStatus.error;
          response.progress = 0;
        }

        // Progress per status processing
        if (jobStatus.status === "processing") {
          response.progress = 50; // Stima generica
        }

        // Se completato, solo indicalo (non include result)
        if (jobStatus.status === "completed") {
          response.progress = 100;
          response.message =
            "Transcription completed. Use /raw or /annotate endpoint.";
        }

        return jsonResponse(response);
      } catch (error) {
        console.error("[Server] Error in /transcribe/:jobId/status:", error);
        return errorResponse(
          error instanceof Error ? error.message : "Failed to get job status",
          500
        );
      }
    }

    // ========================================
    // ENDPOINT 3: GET /transcribe/:jobId/raw
    // Scarica trascrizione raw (testo grezzo da Eleven Labs)
    // ========================================
    const rawMatch = path.match(/^\/transcribe\/([^\/]+)\/raw$/);
    if (rawMatch && method === "GET") {
      try {
        const jobId = rawMatch[1];
        if (!jobId) {
          return errorResponse("Invalid job ID", 400);
        }

        console.log(`[Server] Fetching raw transcription for job ${jobId}`);

        // Try to get job status from memory first
        const jobStatus = transcriptionService.getJobStatus(jobId);

        // If job exists in memory, check its status
        if (jobStatus) {
          if (jobStatus.status === "processing") {
            return errorResponse("Transcription still in progress", 400);
          }

          if (jobStatus.status === "failed") {
            return errorResponse(
              `Transcription failed: ${jobStatus.error || "Unknown error"}`,
              400
            );
          }
        } else {
          console.log(
            `[Server] Job ${jobId} not in memory, attempting to load from filesystem`
          );
        }

        // Try to get raw transcription (works for both in-memory and filesystem jobs)
        const rawTranscription = await transcriptionService.getRawTranscription(
          jobId
        );

        if (!rawTranscription) {
          return errorResponse("Raw transcription not found", 404);
        }

        console.log(
          `[Server] Raw transcription loaded successfully for job ${jobId} (${rawTranscription.length} chars)`
        );

        return new Response(rawTranscription, {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Disposition": `attachment; filename="transcription-raw-${jobId}.txt"`,
            "Access-Control-Allow-Origin": "*",
          },
        });
      } catch (error) {
        console.error("[Server] Error in /transcribe/:jobId/raw:", error);
        return errorResponse(
          error instanceof Error
            ? error.message
            : "Failed to get raw transcription",
          500
        );
      }
    }

    // ========================================
    // ENDPOINT 4: GET /transcribe/:jobId/annotate
    // Annota la trascrizione con OpenAI e ritorna il risultato
    // Se già annotato, ritorna il risultato esistente
    // ========================================
    const annotateMatch = path.match(/^\/transcribe\/([^\/]+)\/annotate$/);
    if (annotateMatch && method === "GET") {
      try {
        const jobId = annotateMatch[1];
        if (!jobId) {
          return errorResponse("Invalid job ID", 400);
        }

        console.log(`[Server] Starting annotation for job ${jobId}`);

        // Verifica che la trascrizione raw esista
        const rawTranscription = await transcriptionService.getRawTranscription(
          jobId
        );
        if (!rawTranscription) {
          console.error(
            `[Server] Raw transcription not found for job ${jobId}`
          );
          return errorResponse("Raw transcription not found", 404);
        }

        console.log(
          `[Server] Raw transcription found (${rawTranscription.length} chars), starting annotation...`
        );

        // Avvia o recupera l'annotazione
        const result = await transcriptionService.annotateTranscription(jobId);

        console.log(
          `[Server] Annotation completed successfully for job ${jobId}`
        );

        return jsonResponse({
          jobId,
          message: "Annotation completed successfully",
          result,
        });
      } catch (error) {
        console.error("[Server] Error in /transcribe/:jobId/annotate:", error);
        console.error(
          "[Server] Error stack:",
          error instanceof Error ? error.stack : "No stack trace"
        );

        const errorMessage =
          error instanceof Error ? error.message : "Unknown error";

        // Errori specifici
        if (errorMessage.includes("not found")) {
          return errorResponse(errorMessage, 404);
        }
        if (errorMessage.includes("still in progress")) {
          return errorResponse(errorMessage, 400);
        }
        if (errorMessage.includes("failed")) {
          return errorResponse(errorMessage, 400);
        }

        return errorResponse(
          `Failed to annotate transcription: ${errorMessage}`,
          500
        );
      }
    }

    // ========================================
    // ENDPOINT 5: GET /transcribe/list
    // Lista tutte le trascrizioni disponibili dal filesystem
    // ========================================
    if (path === "/transcribe/list" && method === "GET") {
      try {
        const transcriptionsDir = "./storage/transcriptions";

        // Leggi tutti i file nella directory
        const files = await readdir(transcriptionsDir);

        // Filtra solo i file .txt
        const txtFiles = files.filter((file) => file.endsWith(".txt"));

        // Ottieni le informazioni per ogni file
        const transcriptions = await Promise.all(
          txtFiles.map(async (filename) => {
            const filePath = join(transcriptionsDir, filename);
            const fileStats = await stat(filePath);

            // Il nome del file è il jobId (senza estensione)
            const jobId = filename.replace(".txt", "");

            // Verifica se esiste un risultato di annotazione
            const resultPath = join("./storage/results", `${jobId}.json`);
            let hasResult = false;
            try {
              await stat(resultPath);
              hasResult = true;
            } catch {
              // File non esiste
            }

            return {
              jobId,
              filename,
              createdAt: fileStats.birthtime.toISOString(),
              modifiedAt: fileStats.mtime.toISOString(),
              size: fileStats.size,
              hasResult,
            };
          })
        );

        // Ordina per data di creazione (più recenti prima)
        transcriptions.sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );

        return jsonResponse({
          transcriptions,
          total: transcriptions.length,
        });
      } catch (error) {
        console.error("[Server] Error in /transcribe/list:", error);
        return errorResponse(
          error instanceof Error
            ? error.message
            : "Failed to list transcriptions",
          500
        );
      }
    }

    // ========================================
    // ENDPOINT 6: POST /transcribe/:jobId/share
    // Genera un link di condivisione per una trascrizione
    // ========================================
    const shareMatch = path.match(/^\/transcribe\/([^\/]+)\/share$/);
    if (shareMatch && method === "POST") {
      try {
        const jobId = shareMatch[1];
        if (!jobId) {
          return errorResponse("Invalid job ID", 400);
        }

        // Verifica che la trascrizione esista
        const rawTranscription = await transcriptionService.getRawTranscription(
          jobId
        );
        if (!rawTranscription) {
          return errorResponse("Transcription not found", 404);
        }

        // Parse body per ottenere eventuale password
        const body = await parseJsonBody(req);
        const password = body?.password;

        // Genera ID univoco per la share
        const shareId = randomUUID();

        // Crea oggetto share
        const shareData = {
          shareId,
          jobId,
          transcription: rawTranscription,
          password: password || null,
          createdAt: new Date().toISOString(),
        };

        // Salva share su filesystem
        const sharePath = join("./storage/shares", `${shareId}.json`);
        await writeFile(sharePath, JSON.stringify(shareData, null, 2), "utf-8");

        console.log(
          `[Server] Share created: ${shareId} for job ${jobId}${
            password ? " (password protected)" : ""
          }`
        );

        return jsonResponse({
          shareId,
          message: "Share link created successfully",
        });
      } catch (error) {
        console.error("[Server] Error in /transcribe/:jobId/share:", error);
        return errorResponse(
          error instanceof Error
            ? error.message
            : "Failed to create share link",
          500
        );
      }
    }

    // ========================================
    // ENDPOINT 7: GET /share/:shareId
    // Visualizza una trascrizione condivisa
    // ========================================
    const shareViewMatch = path.match(/^\/share\/([^\/]+)$/);
    if (shareViewMatch && method === "GET") {
      try {
        const shareId = shareViewMatch[1];
        if (!shareId) {
          return errorResponse("Invalid share ID", 400);
        }

        // Carica share data
        const sharePath = join("./storage/shares", `${shareId}.json`);
        const shareDataStr = await readFile(sharePath, "utf-8");
        const shareData = JSON.parse(shareDataStr);

        // Se protetto da password, mostra form di login
        if (shareData.password) {
          const html = `
<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Trascrizione Protetta</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-gradient-to-br from-blue-50 to-indigo-100 min-h-screen flex items-center justify-center p-4">
  <div class="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full">
    <h1 class="text-2xl font-bold text-gray-800 mb-2">🔒 Trascrizione Protetta</h1>
    <p class="text-gray-600 mb-6">Questa trascrizione è protetta da password.</p>
    
    <form id="passwordForm">
      <input
        type="password"
        id="password"
        placeholder="Inserisci la password"
        class="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent mb-4"
        required
      />
      <button
        type="submit"
        class="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 px-6 rounded-lg transition-colors"
      >
        Sblocca
      </button>
    </form>
    
    <div id="error" class="hidden mt-4 bg-red-50 border border-red-300 rounded-lg p-3 text-red-800 text-sm"></div>
  </div>
  
  <script>
    document.getElementById('passwordForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = document.getElementById('password').value;
      const error = document.getElementById('error');
      
      try {
        const response = await fetch(window.location.href, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password })
        });
        
        if (response.ok) {
          const data = await response.json();
          document.body.innerHTML = \`
            <div class="bg-gradient-to-br from-blue-50 to-indigo-100 min-h-screen p-4">
              <div class="container mx-auto max-w-3xl py-8">
                <div class="bg-white rounded-2xl shadow-xl p-8">
                  <h1 class="text-3xl font-bold text-gray-800 mb-6">📝 Trascrizione</h1>
                  <div class="bg-gray-50 border border-gray-300 rounded-lg p-6 max-h-96 overflow-y-auto">
                    <pre class="whitespace-pre-wrap text-gray-800 font-sans">\${data.transcription}</pre>
                  </div>
                  <p class="text-sm text-gray-500 mt-4">Creata il: \${new Date(data.createdAt).toLocaleString('it-IT')}</p>
                </div>
              </div>
            </div>
          \`;
        } else {
          error.textContent = 'Password errata';
          error.classList.remove('hidden');
        }
      } catch (err) {
        error.textContent = 'Errore durante la verifica';
        error.classList.remove('hidden');
      }
    });
  </script>
</body>
</html>`;
          return new Response(html, {
            status: 200,
            headers: { "Content-Type": "text/html" },
          });
        }

        // Se non protetto, mostra direttamente
        const html = `
<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Trascrizione Condivisa</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-gradient-to-br from-blue-50 to-indigo-100 min-h-screen p-4">
  <div class="container mx-auto max-w-3xl py-8">
    <div class="bg-white rounded-2xl shadow-xl p-8">
      <h1 class="text-3xl font-bold text-gray-800 mb-6">📝 Trascrizione</h1>
      <div class="bg-gray-50 border border-gray-300 rounded-lg p-6 max-h-96 overflow-y-auto">
        <pre class="whitespace-pre-wrap text-gray-800 font-sans">${
          shareData.transcription
        }</pre>
      </div>
      <p class="text-sm text-gray-500 mt-4">Creata il: ${new Date(
        shareData.createdAt
      ).toLocaleString("it-IT")}</p>
    </div>
  </div>
</body>
</html>`;

        return new Response(html, {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      } catch (error) {
        console.error("[Server] Error in /share/:shareId:", error);

        // Se il file non esiste
        if (error instanceof Error && error.message.includes("ENOENT")) {
          const html = `
<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Link Non Trovato</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-gradient-to-br from-blue-50 to-indigo-100 min-h-screen flex items-center justify-center p-4">
  <div class="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full text-center">
    <div class="text-6xl mb-4">🔍</div>
    <h1 class="text-2xl font-bold text-gray-800 mb-2">Link Non Trovato</h1>
    <p class="text-gray-600">Questo link di condivisione non esiste o è scaduto.</p>
  </div>
</body>
</html>`;
          return new Response(html, {
            status: 404,
            headers: { "Content-Type": "text/html" },
          });
        }

        return errorResponse(
          error instanceof Error
            ? error.message
            : "Failed to load shared transcription",
          500
        );
      }
    }

    // ========================================
    // ENDPOINT 8: POST /share/:shareId
    // Verifica password per trascrizione protetta
    // ========================================
    if (shareViewMatch && method === "POST") {
      try {
        const shareId = shareViewMatch[1];
        if (!shareId) {
          return errorResponse("Invalid share ID", 400);
        }

        // Carica share data
        const sharePath = join("./storage/shares", `${shareId}.json`);
        const shareDataStr = await readFile(sharePath, "utf-8");
        const shareData = JSON.parse(shareDataStr);

        // Parse body per ottenere password
        const body = await parseJsonBody(req);
        const password = body?.password;

        // Verifica password
        if (shareData.password !== password) {
          return errorResponse("Invalid password", 401);
        }

        // Password corretta, ritorna la trascrizione
        return jsonResponse({
          transcription: shareData.transcription,
          createdAt: shareData.createdAt,
        });
      } catch (error) {
        console.error("[Server] Error in POST /share/:shareId:", error);
        return errorResponse(
          error instanceof Error ? error.message : "Failed to verify password",
          500
        );
      }
    }

    // ========================================
    // ENDPOINT EXTRA: GET /health
    // Health check e statistiche
    // ========================================
    if (path === "/health" && method === "GET") {
      const stats = transcriptionService.getServiceStats();
      return jsonResponse({
        status: "ok",
        service: "Voice Transcription Service",
        version: "2.0.0",
        stats,
        timestamp: new Date().toISOString(),
      });
    }

    // ========================================
    // Serve Static HTML (Frontend)
    // ========================================
    if (path === "/" && method === "GET") {
      try {
        const file = Bun.file("./public/index.html");
        return new Response(file, {
          headers: {
            "Content-Type": "text/html",
          },
        });
      } catch (error) {
        return errorResponse("Frontend not found", 404);
      }
    }

    // ========================================
    // 404 - Not Found
    // ========================================
    return errorResponse("Endpoint not found", 404);
  },
});

console.log(`[Server] Voice Transcription Service started on port ${PORT}`);
console.log(`\n🌐 Frontend available at: http://localhost:${PORT}\n`);
console.log(`[Server] API Endpoints:`);
console.log(`  - POST /transcribe - Start audio transcription`);
console.log(`  - GET /transcribe/:jobId/status - Check transcription status`);
console.log(
  `  - GET /transcribe/:jobId/raw - Download raw transcription (TXT)`
);
console.log(`  - POST /transcribe/:jobId/share - Generate shareable link`);
console.log(`  - GET /share/:shareId - View shared transcription`);
console.log(`  - GET /health - Health check and statistics`);
