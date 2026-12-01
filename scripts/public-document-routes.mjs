export const PUBLIC_DOCUMENT_ROUTES = Object.freeze([
  {
    path: '/privacy',
    outputPath: 'privacy/index.html',
    title: 'Privacy | OrdenAI',
    description:
      'How OrdenAI handles account, restaurant and customer information.',
    eyebrow: 'Privacidad',
    heading: 'Tu información merece un manejo responsable',
    intro:
      'Conoce qué información procesa OrdenAI, para qué se utiliza y qué opciones tienen los negocios y sus clientes.',
    sections: [
      {
        heading: 'Información y uso',
        body:
          'Procesamos datos de cuenta, configuración, productos, pedidos y operación para prestar, proteger y mejorar el servicio. No vendemos información personal.',
      },
      {
        heading: 'Control y conservación',
        body:
          'Los titulares pueden solicitar acceso, corrección, exportación o eliminación mediante el negocio que recopiló sus datos o escribiendo a soporte.',
      },
    ],
  },
  {
    path: '/terms',
    outputPath: 'terms/index.html',
    title: 'Terms of Service | OrdenAI',
    description: 'Terms for using the OrdenAI restaurant ordering platform.',
    eyebrow: 'Términos',
    heading: 'Reglas claras para usar OrdenAI',
    intro:
      'Estos términos describen las responsabilidades básicas de los negocios y de OrdenAI durante el uso del servicio.',
    sections: [
      {
        heading: 'Responsabilidad del negocio',
        body:
          'Cada negocio mantiene la responsabilidad por su menú, precios, impuestos, alérgenos, atención al cliente y cumplimiento legal.',
      },
      {
        heading: 'Uso aceptable',
        body:
          'No se permite vulnerar cuentas, acceder a otros negocios, enviar contenido ilegal ni utilizar automatizaciones para acosar o enviar mensajes no solicitados.',
      },
    ],
  },
  {
    path: '/accessibility',
    outputPath: 'accessibility/index.html',
    title: 'Accessibility | OrdenAI',
    description: 'OrdenAI accessibility commitments and support channels.',
    eyebrow: 'Accesibilidad',
    heading: 'Una experiencia utilizable por más personas',
    intro:
      'Trabajamos para que los flujos de pedidos y operación sean perceptibles, comprensibles y utilizables con distintas tecnologías de asistencia.',
    sections: [
      {
        heading: 'Nuestro objetivo',
        body:
          'Usamos WCAG 2.2 nivel AA como referencia e incluimos navegación por teclado, foco visible, contraste, zoom, texto alternativo y movimiento reducido.',
      },
      {
        heading: 'Solicitar ayuda',
        body:
          'Si una barrera impide completar una tarea, escribe a support@ordenai.cloud e incluye la página, el dispositivo y la tecnología de asistencia utilizada.',
      },
    ],
  },
  {
    path: '/security',
    outputPath: 'security/index.html',
    title: 'Security | OrdenAI',
    description:
      'An overview of OrdenAI security practices and responsible reporting.',
    eyebrow: 'Seguridad',
    heading: 'Protección por capas para cada negocio',
    intro:
      'OrdenAI aplica controles técnicos y operativos para separar organizaciones, proteger credenciales y reducir el abuso.',
    sections: [
      {
        heading: 'Acceso y aislamiento',
        body:
          'El acceso operativo se limita por organización, ubicación y rol. Los secretos de canales se almacenan cifrados y no se muestran en interfaces públicas.',
      },
      {
        heading: 'Reportar una vulnerabilidad',
        body:
          'Envía un reporte privado a security@ordenai.cloud con pasos de reproducción e impacto, sin publicar datos de terceros.',
      },
    ],
  },
  {
    path: '/status',
    outputPath: 'status/index.html',
    title: 'Service Status | OrdenAI',
    description:
      'OrdenAI service notices and incident communication information.',
    eyebrow: 'Estado del servicio',
    heading: 'Comunicación transparente de disponibilidad',
    intro:
      'Esta página es el punto público para avisos operativos de OrdenAI y no representa una promesa contractual de disponibilidad.',
    sections: [
      {
        heading: 'Avisos actuales',
        body:
          'No hay un aviso activo publicado en esta página. Si observas un problema, contacta a support@ordenai.cloud con la hora y la ruta afectada.',
      },
      {
        heading: 'Comunicación de incidentes',
        body:
          'Los incidentes confirmados se actualizarán con alcance, mitigación y recuperación sin publicar detalles que debiliten la seguridad.',
      },
    ],
  },
]);

export const PUBLIC_DOCUMENT_PATHS = Object.freeze(
  PUBLIC_DOCUMENT_ROUTES.map(({ path }) => path),
);

export function canonicalForPublicDocument(documentRoute, origin) {
  return `${origin}${documentRoute.path}`;
}
