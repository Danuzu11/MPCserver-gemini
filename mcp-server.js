#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

// Función helper para reemplazar axios con fetch
async function fetchData(url, options = {}) {
  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MCP-Server/1.0.0',
        ...options.headers
      },
      timeout: 30000 // 30 segundos timeout
    });
    
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status} - ${response.statusText}`);
    }
    return response;
  } catch (error) {
    console.error(`Error en fetch a ${url}:`, error.message);
    throw error;
  }
}

// Configuración de la API - recibir como parámetro desde chat-web.js
const API_BASE_URL = process.argv[2];

console.log('🔧 MCP Server iniciado con API_BASE_URL:', API_BASE_URL);

// TAREA: Pensar como se pueden automatizar la creacion de endpoints y herramientas y sincronizacion con el MCP

// Definir las herramientas disponibles
const tools= [
  {
    name: 'get_empleados',
    description: 'Obtiene la lista de empleados de la empresa con filtros opcionales',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'ID específico del empleado a buscar'
        },
        departamento: {
          type: 'string',
          description: 'Filtrar empleados por departamento'
        },
        estado: {
          type: 'string',
          description: 'Filtrar empleados por estado (activo, inactivo)',
          enum: ['activo', 'inactivo']
        }
      }
    }
  },
  {
    name: 'create_empleado',
    description: 'Crea un nuevo empleado en el sistema',
    inputSchema: {
      type: 'object',
      properties: {
        nombre: {
          type: 'string',
          description: 'Nombre completo del empleado'
        },
        cargo: {
          type: 'string',
          description: 'Cargo del empleado'
        },
        departamento: {
          type: 'string',
          description: 'Departamento al que pertenece'
        },
        email: {
          type: 'string',
          description: 'Correo electrónico del empleado'
        },
        telefono: {
          type: 'string',
          description: 'Número de teléfono (opcional)'
        },
        salario: {
          type: 'number',
          description: 'Salario del empleado (opcional)'
        }
      },
      required: ['nombre', 'cargo', 'departamento', 'email']
    }
  },
  {
    name: 'get_empleado_by_id',
    description: 'Obtiene información detallada de un empleado específico por su ID',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'ID del empleado a buscar'
        }
      },
      required: ['id']
    }
  },
  {
    name: 'get_empleados_por_departamento',
    description: 'Obtiene todos los empleados de un departamento específico',
    inputSchema: {
      type: 'object',
      properties: {
        departamento: {
          type: 'string',
          description: 'Nombre del departamento'
        }
      },
      required: ['departamento']
    }
  },
  {
    name: 'get_estadisticas_empleados',
    description: 'Obtiene estadísticas generales de los empleados',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'get_clientes',
    description: 'Obtiene la lista de clientes de la empresa con filtros opcionales',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'ID específico del cliente a buscar'
        },
        tipoCliente: {
          type: 'string',
          description: 'Filtrar clientes por tipo (natural, corporativo)',
          enum: ['natural', 'corporativo']
        },
        estado: {
          type: 'string',
          description: 'Filtrar clientes por estado (activo, inactivo)',
          enum: ['activo', 'inactivo']
        },
        nombre: {
          type: 'string',
          description: 'Buscar cliente por nombre o contacto'
        }
      }
    }
  },
  {
    name: 'create_cliente',
    description: 'Crea un nuevo cliente en el sistema',
    inputSchema: {
      type: 'object',
      properties: {
        nombre: {
          type: 'string',
          description: 'Nombre del cliente o empresa'
        },
        nit: {
          type: 'string',
          description: 'NIT del cliente'
        },
        contacto: {
          type: 'string',
          description: 'Nombre de la persona de contacto'
        },
        email: {
          type: 'string',
          description: 'Correo electrónico del cliente'
        },
        telefono: {
          type: 'string',
          description: 'Número de teléfono (opcional)'
        },
        direccion: {
          type: 'string',
          description: 'Dirección del cliente (opcional)'
        },
        tipoCliente: {
          type: 'string',
          description: 'Tipo de cliente (natural, corporativo)',
          enum: ['natural', 'corporativo']
        }
      },
      required: ['nombre', 'nit', 'contacto', 'email']
    }
  },
  {
    name: 'get_proveedores',
    description: 'Obtiene la lista de proveedores de la empresa con filtros opcionales',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'ID específico del proveedor a buscar'
        },
        tipoServicio: {
          type: 'string',
          description: 'Filtrar proveedores por tipo de servicio'
        },
        categoria: {
          type: 'string',
          description: 'Filtrar proveedores por categoría'
        },
        estado: {
          type: 'string',
          description: 'Filtrar proveedores por estado (activo, inactivo)',
          enum: ['activo', 'inactivo']
        },
        nombre: {
          type: 'string',
          description: 'Buscar proveedor por nombre o contacto'
        }
      }
    }
  },
  {
    name: 'create_proveedor',
    description: 'Crea un nuevo proveedor en el sistema',
    inputSchema: {
      type: 'object',
      properties: {
        nombre: {
          type: 'string',
          description: 'Nombre del proveedor'
        },
        nit: {
          type: 'string',
          description: 'NIT del proveedor'
        },
        contacto: {
          type: 'string',
          description: 'Nombre de la persona de contacto'
        },
        email: {
          type: 'string',
          description: 'Correo electrónico del proveedor'
        },
        telefono: {
          type: 'string',
          description: 'Número de teléfono (opcional)'
        },
        direccion: {
          type: 'string',
          description: 'Dirección del proveedor (opcional)'
        },
        tipoServicio: {
          type: 'string',
          description: 'Tipo de servicio que ofrece'
        },
        categoria: {
          type: 'string',
          description: 'Categoría del proveedor'
        }
      },
      required: ['nombre', 'nit', 'contacto', 'email']
    }
  },
  {
    name: 'get_documentos',
    description: 'Obtiene la lista de documentos disponibles para consulta',
    inputSchema: {
      type: 'object',
      properties: {
        categoria: {
          type: 'string',
          description: 'Filtrar documentos por categoría'
        },
        nombre: {
          type: 'string',
          description: 'Buscar documento por nombre o descripción'
        }
      }
    }
  },
  
];

// Crear el servidor MCP
const server = new Server({
  name: 'empresa-mcp-server',
  version: '1.0.0',
});

// Manejar listado de herramientas
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools,
  };
});

// Manejar llamadas a herramientas
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case 'get_empleados': {
        const params = new URLSearchParams();
        if (args && args.id) params.append('id', String(args.id));
        if (args && args.departamento) params.append('departamento', String(args.departamento));
        if (args && args.estado) params.append('estado', String(args.estado));

        const response = await fetchData(`${API_BASE_URL}/empleados?${params.toString()}`);
        console.log("log Fetch: ", response);
        const data = await response.json();
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(data, null, 2)
            }
          ]
        };
      }

      case 'create_empleado': {
        const response = await fetchData(`${API_BASE_URL}/empleados`, {
          method: 'POST',
          body: JSON.stringify(args || {})
        });
        const data = await response.json();
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(data, null, 2)
            }
          ]
        };
      }

      case 'get_empleado_by_id': {
        const response = await fetch(`${API_BASE_URL}/empleados?id=${args?.id || ''}`);
        const data = await response.json();
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(data, null, 2)
            }
          ]
        };
      }

      case 'get_empleados_por_departamento': {
        const response = await fetch(`${API_BASE_URL}/empleados?departamento=${args?.departamento || ''}`);
        const data = await response.json();
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(data, null, 2)
            }
          ]
        };
      }

      case 'get_estadisticas_empleados': {
        // Obtener todos los empleados
        const response = await fetch(`${API_BASE_URL}/empleados`);
        const responseData = await response.json();
        const empleados = responseData.data || [];
        
        // Calcular estadísticas
        const estadisticas = {
          total_empleados: empleados.length,
          por_departamento: {},
          salario_promedio: 0,
          empleados_activos: empleados.filter(emp => emp.estado === 'activo').length,
          empleados_inactivos: empleados.filter(emp => emp.estado === 'inactivo').length
        };

        // Agrupar por departamento
        empleados.forEach(emp => {
          if (!estadisticas.por_departamento[emp.departamento]) {
            estadisticas.por_departamento[emp.departamento] = 0;
          }
          estadisticas.por_departamento[emp.departamento]++;
        });

        // Calcular salario promedio
        const salarios = empleados.map(emp => emp.salario || 0);
        estadisticas.salario_promedio = salarios.length > 0 
          ? Math.round(salarios.reduce((a, b) => a + b, 0) / salarios.length)
          : 0;

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(estadisticas, null, 2)
            }
          ]
        };
      }

      case 'get_clientes': {
        const params = new URLSearchParams();
        if (args && args.id) params.append('id', String(args.id));
        if (args && args.tipoCliente) params.append('tipoCliente', String(args.tipoCliente));
        if (args && args.estado) params.append('estado', String(args.estado));
        if (args && args.nombre) params.append('nombre', String(args.nombre));

        const response = await fetch(`${API_BASE_URL}/clientes?${params.toString()}`);
        const data = await response.json();
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(data, null, 2)
            }
          ]
        };
      }

      case 'create_cliente': {
        const response = await fetch(`${API_BASE_URL}/clientes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(args || {})
        });
        const data = await response.json();
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(data, null, 2)
            }
          ]
        };
      }

      case 'get_proveedores': {
        const params = new URLSearchParams();
        if (args && args.id) params.append('id', String(args.id));
        if (args && args.tipoServicio) params.append('tipoServicio', String(args.tipoServicio));
        if (args && args.categoria) params.append('categoria', String(args.categoria));
        if (args && args.estado) params.append('estado', String(args.estado));
        if (args && args.nombre) params.append('nombre', String(args.nombre));

        const response = await fetch(`${API_BASE_URL}/proveedores?${params.toString()}`);
        const data = await response.json();
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(data, null, 2)
            }
          ]
        };
      }

      case 'create_proveedor': {
        const response = await fetch(`${API_BASE_URL}/proveedores`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(args || {})
        });
        const data = await response.json();
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(data, null, 2)
            }
          ]
        };
      }

      case 'get_documentos': {
        const params = new URLSearchParams();
        if (args && args.categoria) params.append('categoria', String(args.categoria));
        if (args && args.nombre) params.append('nombre', String(args.nombre));

        const response = await fetch(`${API_BASE_URL}/documentos?${params.toString()}`);
        const data = await response.json();
        
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(data, null, 2)
            }
          ]
        };
      }

      default:
        throw new Error(`Herramienta desconocida: ${name}`);
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Error desconocido';
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${errorMessage}`
        }
      ],
      isError: true
    };
  }
});

// Función principal
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('Servidor MCP de Empresa iniciado');
}

// Manejar errores no capturados
process.on('uncaughtException', (error) => {
  console.error('Error no capturado:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('Promesa rechazada no manejada:', reason);
  process.exit(1);
});

// Iniciar el servidor
main().catch((error) => {
  console.error('Error al iniciar el servidor:', error);
  process.exit(1);
});
