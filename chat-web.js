// Servidor web que integra MCP con Google AI usando @ai-sdk/google
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

import { google } from '@ai-sdk/google';
import { generateText } from 'ai';


// Cargar variables de entorno
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3003;

// Middleware
app.use(express.json());
app.use(express.static('public'));

// Configuración de CORS
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  
  // Manejar preflight requests
  if (req.method === 'OPTIONS') {
    res.sendStatus(200);
  } else {
    next();
  }
});

// Configuración de Google AI usando @ai-sdk/google
const googleModel = google('gemini-1.5-flash');
const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;

// Verificar que la API key esté disponible
if (!apiKey) {
  console.error('❌ Error: No se encontró la API key de Google AI');
  console.error('   Configura GOOGLE_GENERATIVE_AI_API_KEY o GEMINI_API_KEY en tu archivo .env');
  process.exit(1);
}

console.log('✅ API key de Google AI configurada correctamente');

// Configuración de la API
const API_BASE_URL = process.env.API_BASE_URL

console.log('🔧 Configuración Chat Web:');
console.log('   API_BASE_URL:', API_BASE_URL);
console.log('   PORT:', process.env.PORT || '3003');

// Cliente MCP global
let mcpClient = null;
let mcpTools = [];

// Obtener nombres de documentos disponibles desde Asistente-Empresarial
async function getAvailableDocumentNames() {
  try {
    const response = await fetch(`${API_BASE_URL}/documentos`, {
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MCP-Chat-Web/1.0.0'
      },
      timeout: 10000
    });
    
    if (!response.ok) {
      console.warn(`Error al obtener documentos: ${response.status}`);
      return [];
    }
    
    const data = await response.json();
    const docs = Array.isArray(data?.data) ? data.data : [];
    return docs.map(d => d.nombre).filter(Boolean);
  } catch (error) {
    console.warn('Error al obtener documentos disponibles:', error.message);
    return [];
  }
}

// Normaliza el texto del modelo para comparación estricta
function normalizeModelText(text) {
  if (!text) return '';
  let t = String(text).trim();
  // Remover fences de código y comillas
  t = t.replace(/^```[a-zA-Z]*\n?/g, '').replace(/```$/g, '');
  t = t.replace(/^['"\s]+|['"\s]+$/g, '');
  // Reemplazar saltos de línea y tabs por espacios simples
  t = t.replace(/[\r\n\t]+/g, ' ');
  // Compactar espacios
  t = t.replace(/\s{2,}/g, ' ').trim();
  return t.toLowerCase();
}

// Extraer nombre de archivo pedido por el modelo, comparando contra la lista disponible (igualdad exacta)
async function extractRequestedFilenameFromResponse(text) {
  const availableNames = await getAvailableDocumentNames();
  if (!text || !availableNames?.length) return null;
  const normalized = normalizeModelText(text);
  for (const name of availableNames) {
    if (!name) continue;
    const nameNormalized = normalizeModelText(name);
    if (normalized === nameNormalized) return name;
  }
  return null;
}

// Maneja intención de descarga detectada en la respuesta del modelo
// Si encuentra un nombre válido, delega la descarga a @Asistente-Empresarial y retorna
// un objeto de resultado compatible con la respuesta de procesarConsulta. Si no, retorna null.
async function handleDocumentDownloadIntent({ modelText, history, consulta, herramientasUsadas = [], resultados = {} }) {

  const matchedFilename = await extractRequestedFilenameFromResponse(modelText);

  if (!matchedFilename) return null;

  const payloadMessage = `Descarga ${matchedFilename}`;
  try {
    const asistenteResponse = await fetch(`${API_BASE_URL}/chat`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'User-Agent': 'MCP-Chat-Web/1.0.0'
      },
      body: JSON.stringify({ message: payloadMessage, history }),
      timeout: 30000
    });

    console.log("🔍 respuesta de asistente-empresarial: ", asistenteResponse);

    if (!asistenteResponse.ok) return null;

    const asistenteData = await asistenteResponse.json();
    if (asistenteData?.documentAttachment) {
      return {
        consulta,
        respuesta: asistenteData.message,
        herramientas_usadas: herramientasUsadas,
        resultados_herramientas: resultados,
        razon: 'Documento procesado por Asistente-Empresarial (detección dinámica)',
        documentAttachment: asistenteData.documentAttachment
      };
    }
  } catch (error) {
    console.log('⚠️ Error al enviar a Asistente-Empresarial:', error?.message || String(error));
  }

  return null;
}

// Conectar con MCP
async function conectarMCP() {
  try {
    console.log('🔌 Conectando con servidor MCP...');
    console.log('📤 Pasando API_BASE_URL como parámetro:', API_BASE_URL);
    
    mcpClient = new Client({
      name: 'chat-web-mcp-client',
      version: '1.0.0',
    });

    const transport = new StdioClientTransport({
      command: 'node',
      args: ['mcp-server.js', API_BASE_URL],
      cwd: process.cwd()
    });

    await mcpClient.connect(transport);
    
    // Obtener herramientas disponibles
    const toolsResponse = await mcpClient.listTools();
    mcpTools = toolsResponse.tools;
    
    console.log('✅ Conectado al servidor MCP');
    console.log(`📋 Herramientas disponibles: ${mcpTools.length}`);
    
    return true;
  } catch (error) {
    console.error('❌ Error al conectar con MCP:', error.message);
    return false;
  }
}

// Preguntar a la IA si se necesitan herramientas MCP y evaluar la complejidad
async function askIAIfNeedMCPtools(googleModel, apiKey, consulta) { 
  const promptRouter = `
    Tu tarea es decidir si se deben usar herramientas MCP Y evaluar la complejidad.
    Herramientas válidas: ${mcpTools.map(t => t.name).join(', ')}.

    REGLAS PARA DOCUMENTOS:
    - NO uses herramientas para descargar. Si detectas intención de descarga válida, responde "No se necesitan herramientas" y deja que el backend maneje la descarga.
    - Puedes usar herramientas solo para listar documentos disponibles (get_documentos) si el usuario lo solicita.

    EVALUACIÓN DE COMPLEJIDAD (1-10):
    1-3: Simple (una acción)
    4-6: Moderada (2-3 acciones)
    7-10: Compleja (múltiples pasos, análisis profundo)

    RESPONDE ESTRICTAMENTE en UNO de los siguientes formatos:
    1) Si NO se necesitan herramientas:
    No se necesitan herramientas
    2) Si SÍ se necesitan herramientas (una sola línea JSON):
    {"herramientas":[{"nombre":"nombre_de_la_herramienta","parametros":{}}],"razon":"Motivo para usar las herramientas","complejidad":8}

    Consulta del usuario: "${consulta}"
  `;

  const { text: IAresponse } = await generateText({
    model: googleModel,
    apiKey: apiKey,
    prompt: promptRouter,
  });

  let IAresponseNormalized = (IAresponse || '').trim();
  IAresponseNormalized = IAresponseNormalized.replace(/^```[a-zA-Z]*\n?/g, '')
    .replace(/```$/g, '')
    .trim();

  return IAresponseNormalized;
}

// Extraer herramientas, razón y complejidad del JSON en la respuesta de la IA
function extractJSONFromIAresponse(IAresponse) {
  if (IAresponse === "No se necesitan herramientas") {
    return { herramientasUsar: [], razon: 'No se necesitan herramientas', complejidad: 1 };
  } else {
    const firstBrace = IAresponse.indexOf('{');
    const lastBrace = IAresponse.lastIndexOf('}');

    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      const jsonText = IAresponse.slice(firstBrace, lastBrace + 1);

      try {
        const parsed = JSON.parse(jsonText);
        return { 
          herramientasUsar: Array.isArray(parsed.herramientas) ? parsed.herramientas : [], 
          razon: typeof parsed.razon === 'string' ? parsed.razon : '',
          complejidad: typeof parsed.complejidad === 'number' ? parsed.complejidad : 1
        };
      } catch (parseError) {
        console.error('Error al parsear el JSON de la IA:', parseError);
        return { herramientasUsar: [], razon: 'No se pudo parsear la respuesta', complejidad: 1 };
      }
    }
  }
  return { herramientasUsar: [], razon: 'No se encontró JSON en la respuesta', complejidad: 1 };
}

// // Ejecutar las herramientas MCP atarves de llamar a la funcion callTool del cliente MCP
async function executeMpcTools(tools, mcpClient, modoPasoAPaso = false, plan = null) {
  let results = {};
  
  if (modoPasoAPaso && plan) {
    console.log('🔄 Ejecutando en modo paso a paso...');
    // TODO : Para cuendo ya estemos integrados a una DB : 
    // 1./ Guarda cada paso guardar en la DB y a medida que se vaya completando enviar un mensaje al usuario
    // 2./ Tenemos que validar cada paso que se vaya ejecutando
    // 3./ 
    for (const paso of plan.pasos) {
      try {
        console.log(`📋 Ejecutando paso ${paso.numero}: ${paso.accion}`);
        
        const result = await mcpClient.callTool({
          name: paso.herramienta,
          arguments: paso.parametros || {}
        });
        
        results[`paso_${paso.numero}`] = {
          accion: paso.accion,
          resultado: result.content[0].text,
          exito: true
        };
        
        console.log(`✅ Paso ${paso.numero} completado`);
        
      } catch (error) {
        console.log(`❌ Error en paso ${paso.numero}: ${error.message}`);
        results[`paso_${paso.numero}`] = {
          accion: paso.accion,
          error: error.message,
          exito: false
        };
        // Continuar con el siguiente paso
      }
    }
  } else {
    // Modo normal (lógica actual)
    if(tools.length > 0){
      for (const tool of tools) {
        if (mcpTools.find(t => t.name === tool.nombre)) {
          const result = await mcpClient.callTool({
            name: tool.nombre,
            arguments: tool.parametros || {}
          });
          results[tool.nombre] = result.content[0].text;
        }
      }
    }
  }

  return results;
}

// Generar el plan de pasos usando las herramientas disponibles
async function generarPlanPasos(consulta, complejidad, herramientasUsar, googleModel, apiKey) {
  const promptPlanificacion = `
    Para esta consulta compleja (nivel ${complejidad}), crea un plan de pasos usando las herramientas disponibles:
    
    Consulta: "${consulta}"
    Herramientas a usar: ${herramientasUsar.map(h => h.nombre).join(', ')}
    
    Responde con un JSON válido:
    {
      "pasos": [
        {"numero": 1, "accion": "Descripción del paso", "herramienta": "nombre_herramienta", "parametros": {}},
        {"numero": 2, "accion": "Descripción del paso", "herramienta": "nombre_herramienta", "parametros": {}}
      ]
    }
  `;
  
  const { text: IAresponse } = await generateText({
    model: googleModel,
    prompt: promptPlanificacion
  });
  
  console.log("IAresponse plan de pasos: ", IAresponse);

  try {
    const firstBrace = IAresponse.indexOf('{');
    const lastBrace = IAresponse.lastIndexOf('}');

    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      const jsonText = IAresponse.slice(firstBrace, lastBrace + 1);
      try {
        return JSON.parse(jsonText);
      } catch (error) {
        console.error('Error al parsear plan de pasos:', error);
        return null;
      }
    }
  } catch (error) {
    console.error('Error principal antes de parsear:', error);
    return null;
  }

}

// Generar la respuesta final usando la nueva API, es la que interactuara con el usuario al final
async function finalResponsePrompt(razon, resultados, messages, googleModel, apiKey) {

      // Generar el prompt final, no un prompt con instrucciones
      const promptFinal = `
      --- Contexto Adicional Obtenido para Responder ---
      Motivo por el que se usaron herramientas: ${razon}
      Resultados de las herramientas: ${JSON.stringify(resultados, null, 2)}
  
      --- Fin del Contexto Adicional ---
  
      LINEAMIENTOS PARA LA RESPUESTA:
      - No inventes adjuntos ni confirmes descargas si no se ejecutó una herramienta válida.
      - Si se solicitó un documento NO válido, responde claramente: "No encuentro ese documento. Solo dispongo de: {escribe los documentos disponibles separados por comas}. Usa exactamente el nombre del documento."
      - Si no se solicito descargar documentos, responde normalmente con la información disponible, si pregunta informacion de los documentos dile que te puede decir que los descarges SOLO DECIRLE no puedes descargar , cuando el solicite descargar responde unicamente el nombre del documento como se te indico SIN EXCEPCIONES.
      - SI DETECTAS QUE EL USUARIO QUIERE DESCARGAR UN DOCUMENTO VALIDO, NO USES HERRAMIENTAS Y RESPONDE UNICAMENTE EL NOMBRE DEL DOCUMENTO sin saltos de linea ni nada mas.
      `;
  
      // Agregar el contexto adicional al último mensaje del usuario
      const lastMessage = messages[messages.length - 1];
      lastMessage.content = `${lastMessage.content}\n\n${promptFinal}`;
  
  
      // Prompt para el sistema aqui le decimos que eres y que puedes hacer a gemini
      const systemPrompt = `Eres un asistente empresarial especializado en gestión empresarial.
  
      Contexto: CODE PONCE S.A. - RIF: J-12345678-9
      Especializada en servicios tecnológicos y consultoría.
      
      Tienes acceso a herramientas para consultar:
      - Empleados (listar, crear, estadísticas)
      - Clientes (listar, crear, filtrar)
      - Proveedores (listar, crear, filtrar)
      - Documentos (listar)  
  
      REGLAS ESTRICTAS PARA DOCUMENTOS:
      1) Nunca inventes ni simules archivos adjuntos.
      2) NO uses herramientas MCP para descargar. Si el usuario pide descargar o ver un documento válido, responde corto confirmando la intención y deja que el backend gestione la descarga.
      3) Si el usuario pide un documento que NO está en la lista, NO uses herramientas y responde claramente que solo dispones de los documentos listados.
  
      Responde siempre en español de manera profesional y útil.`;
  
      // Generar respuesta final usando la nueva API
      const { text: respuesta } = await generateText({
        model: googleModel,
        apiKey: apiKey,
        system: systemPrompt,
        messages: messages,
      });

      return respuesta;
}

// Construir el contexto del historial de conversación
function buildMessagesHistory(history, consulta, maxHistoryLength, messages) {

  if(history.length > 0){
    const recentHistory = history.slice(-maxHistoryLength);

    messages = [
      ...recentHistory.map((msg) => ({
          role: msg.role === 'user' ? 'user' : 'assistant',
          content: msg.content
      })),
      {
          role: 'user',
          content: consulta
      }
    ];
  }else{
    messages = [
      {
          role: 'user',
          content: consulta
      }
    ];
  }

  return messages;
}

// Procesar consulta con Gemini y MCP
async function procesarConsulta(consulta, history = []) {
  try {
    if (!mcpClient) {
      throw new Error('No hay conexión con el servidor MCP');
    }

    // Evaluar complejidad y herramientas 
    const analisisNormalizado = await askIAIfNeedMCPtools(googleModel, apiKey, consulta);
    console.log("analisis luego de normalizar: ", analisisNormalizado);

    // Extraer herramientas, razón y complejidad que viene del JSON de la IA
    const { herramientasUsar, razon, complejidad } = extractJSONFromIAresponse(analisisNormalizado);
    console.log(`📊 Complejidad detectada: ${complejidad}/10`);

    let resultados = {};
    let plan = null;
    let modoPasoAPaso = false;

    // Si es complejo (4+), generar plan de pasos
    if (complejidad >= 4 && herramientasUsar.length > 0) {
      console.log('�� Generando plan de pasos...');
      plan = await generarPlanPasos(consulta, complejidad, herramientasUsar, googleModel, apiKey);
      modoPasoAPaso = true;
    }

    // Ejecutar herramientas, evaluando si usar plan de pasos o una consulta simple
    resultados = await executeMpcTools(herramientasUsar, mcpClient, modoPasoAPaso, plan);

    // Construir mensajes y generar respuesta final
    const maxHistoryLength = 10; 
    let messages = buildMessagesHistory(history, consulta, maxHistoryLength, []);

    // Generar la respuesta final
    const respuesta = await finalResponsePrompt(razon, resultados, messages, googleModel, apiKey);

    // Detección de documentos
    const downloadHandled = await handleDocumentDownloadIntent({
      modelText: respuesta,
      history,
      consulta,
      herramientasUsadas: herramientasUsar,
      resultados
    });

    if (downloadHandled) return downloadHandled;

    // 6. Respuesta final
    return {
      consulta,
      respuesta,
      herramientas_usadas: herramientasUsar,
      resultados_herramientas: resultados,
      razon,
      complejidad,
      modo_ejecucion: modoPasoAPaso ? 'paso_a_paso' : 'normal',
      plan: plan ? plan.pasos : null,
      downloadAction: null,
      documentAttachment: null
    };

  } catch (error) {
    throw new Error(`Error al procesar consulta: ${error.message}`);
  }
}

// Endpoint raíz - servir la interfaz web
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Endpoint para consultas
app.post('/api/consulta', async (req, res) => {
  try {
    const { consulta, history = [] } = req.body;
    
    if (!consulta) {
      return res.status(400).json({ error: 'Consulta requerida' });
    }

    if (!mcpClient) {
      return res.status(503).json({ error: 'Servidor MCP no disponible' });
    }

    const resultado = await procesarConsulta(consulta, history);
    res.json({
      success: true,
      ...resultado,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ 
      error: 'Error al procesar consulta',
      mensaje: error.message 
    });
  }
});

// Endpoint para listar herramientas
app.get('/api/tools', (req, res) => {
  res.json({
    herramientas: mcpTools.map(tool => ({
      nombre: tool.name,
      descripcion: tool.description,
      parametros: tool.inputSchema?.properties || {}
    })),
    total: mcpTools.length
  });
});

// Endpoint para estado
app.get('/api/status', (req, res) => {
  res.json({
    status: mcpClient ? 'OK' : 'ERROR',
    mcp_conectado: !!mcpClient,
    herramientas_disponibles: mcpTools.length,
    timestamp: new Date().toISOString()
  });
});

// Endpoint para descargar documentos
app.get('/api/download/:filename', async (req, res) => {
  try {
    const filename = decodeURIComponent(req.params.filename);
    
    // Lista de documentos permitidos (seguridad)
    const allowedDocuments = [
      'CUENTAS POR COBRAR.pdf',
      'ORDENES DE COMPRA.pdf',
      'PETICIONES DE OFERTA.pdf'
    ];
    
    if (!allowedDocuments.includes(filename)) {
      return res.status(404).json({ error: 'Documento no encontrado' });
    }

    // Hacer la petición a la API de documentos
    const response = await fetch(`${API_BASE_URL}/documentos/${encodeURIComponent(filename)}`, {
      headers: {
        'User-Agent': 'MCP-Chat-Web/1.0.0'
      },
      timeout: 30000
    });
    
    if (!response.ok) {
      console.error(`Error al obtener documento: ${response.status} - ${response.statusText}`);
      return res.status(response.status).json({ error: 'Error al obtener documento' });
    }

    const buffer = await response.arrayBuffer();

    // Configurar headers para descarga
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.byteLength,
      'Cache-Control': 'no-cache',
    });

    // Enviar el archivo
    res.send(Buffer.from(buffer));

  } catch (error) {
    console.error('Error al descargar documento:', error);
    res.status(500).json({ 
      error: 'Error al descargar documento',
      mensaje: error.message 
    });
  }
});

// Iniciar servidor
async function iniciarServidor() {
  // Conectar con MCP
  const conectado = await conectarMCP();
  if (!conectado) {
    console.error('❌ No se pudo conectar con el servidor MCP');
    console.log('💡 Asegúrate de que la API de empleados esté ejecutándose en puerto 3000');
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log(`🚀 Chat Web Gemini-MCP ejecutándose en puerto ${PORT}`);
    console.log(`🌐 Accede a: http://localhost:${PORT}`);
    console.log(`📊 Endpoints disponibles:`);
    console.log(`   GET  / - Interfaz web del chat`);
    console.log(`   POST /api/consulta - Procesar consulta`);
    console.log(`   GET  /api/tools - Listar herramientas MCP`);
    console.log(`   GET  /api/status - Estado del servidor`);
  });
}

// Manejar cierre del servidor
process.on('SIGINT', async () => {
  console.log('\n🔄 Cerrando servidor...');
  if (mcpClient) {
    await mcpClient.close();
  }
  process.exit(0);
});

// Iniciar
iniciarServidor();
