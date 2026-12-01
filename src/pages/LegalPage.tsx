import { ArrowLeft, ShieldCheck, UtensilsCrossed } from 'lucide-react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from '../components/LanguageSwitcher';

export type PublicDocumentKind =
  | 'privacy'
  | 'terms'
  | 'accessibility'
  | 'security'
  | 'status';

interface LegalPageProps {
  kind: PublicDocumentKind;
}

interface DocumentContent {
  eyebrow: string;
  title: string;
  intro: string;
  updated: string;
  sections: Array<{ heading: string; body: string }>;
}

const CONTENT: Record<'es' | 'en', Record<PublicDocumentKind, DocumentContent>> = {
  es: {
    privacy: {
      eyebrow: 'Privacidad',
      title: 'Tu información merece un manejo responsable',
      intro:
        'Este aviso explica qué información procesa OrdenAI, para qué se utiliza y qué opciones tienen los negocios y sus clientes.',
      updated: 'Actualizado el 25 de julio de 2026',
      sections: [
        {
          heading: 'Información que procesamos',
          body: 'Procesamos datos de cuenta y configuración del negocio, productos, pedidos, operación e integraciones. Los datos de clientes pueden incluir nombre, teléfono, preferencias y detalles necesarios para atender un pedido.',
        },
        {
          heading: 'Cómo la utilizamos',
          body: 'Usamos la información para autenticar usuarios, operar los flujos de pedido, mostrar reportes, proteger el servicio, resolver incidentes y cumplir solicitudes de soporte. No vendemos información personal.',
        },
        {
          heading: 'Conservación y control',
          body: 'Cada negocio es responsable de definir una conservación adecuada para sus clientes. Los titulares pueden solicitar acceso, corrección, exportación o eliminación mediante el negocio que recopiló los datos o escribiendo a soporte.',
        },
        {
          heading: 'Proveedores y transferencias',
          body: 'OrdenAI utiliza proveedores de infraestructura, autenticación, mensajería y procesamiento de IA únicamente para prestar el servicio. La ubicación y disponibilidad regional dependen de la configuración contratada; no afirmamos residencia regional donde aún no esté habilitada.',
        },
      ],
    },
    terms: {
      eyebrow: 'Términos',
      title: 'Reglas claras para usar OrdenAI',
      intro:
        'Estos términos establecen las responsabilidades básicas para usar el sandbox y el servicio beta de OrdenAI.',
      updated: 'Actualizado el 25 de julio de 2026',
      sections: [
        {
          heading: 'Sandbox y servicio beta',
          body: 'El sandbox es una simulación y no requiere tarjeta. Los espacios verificados usan un servicio beta sujeto a límites de uso y disponibilidad. Esto no constituye una promesa de gratuidad permanente; cualquier condición comercial futura se comunicará antes de aplicarse.',
        },
        {
          heading: 'Responsabilidad del negocio',
          body: 'El negocio mantiene la responsabilidad por su menú, precios, impuestos, disponibilidad, alérgenos, atención al cliente y cumplimiento legal. Debe revisar los pedidos antes de prepararlos o cobrarlos.',
        },
        {
          heading: 'Pagos externos',
          body: 'OrdenAI puede compartir enlaces de pago alojados por terceros, pero abrir un enlace no confirma el pago. El negocio debe verificar la confirmación del proveedor antes de marcar un pedido como pagado.',
        },
        {
          heading: 'Uso aceptable',
          body: 'No se permite abusar del servicio, vulnerar cuentas, enviar contenido ilegal, intentar acceder a otros negocios ni utilizar automatizaciones para acosar o enviar mensajes no solicitados.',
        },
      ],
    },
    accessibility: {
      eyebrow: 'Accesibilidad',
      title: 'Una experiencia utilizable por más personas',
      intro:
        'Trabajamos para que los flujos de pedidos y operación sean perceptibles, comprensibles y utilizables con distintas tecnologías de asistencia.',
      updated: 'Actualizado el 25 de julio de 2026',
      sections: [
        {
          heading: 'Nuestro objetivo',
          body: 'Diseñamos con WCAG 2.2 nivel AA como referencia, incluyendo navegación por teclado, foco visible, contraste, zoom, texto alternativo, movimiento reducido y compatibilidad con lectores de pantalla.',
        },
        {
          heading: 'Dispositivos y tamaños',
          body: 'Probamos desde teléfonos de 320 px hasta tabletas, escritorios y pantallas de cocina. Los controles principales mantienen objetivos táctiles de al menos 44 por 44 píxeles.',
        },
        {
          heading: 'Solicitar ayuda',
          body: 'Si una barrera impide completar una tarea, escribe a support@ordenai.cloud e incluye la página, el dispositivo y la tecnología de asistencia utilizada. Priorizaremos una alternativa accesible.',
        },
      ],
    },
    security: {
      eyebrow: 'Seguridad',
      title: 'Protección por capas para cada negocio',
      intro:
        'OrdenAI aplica controles técnicos y operativos para separar organizaciones, proteger credenciales y reducir el abuso.',
      updated: 'Actualizado el 25 de julio de 2026',
      sections: [
        {
          heading: 'Acceso y aislamiento',
          body: 'Las cuentas se autentican mediante Firebase y el acceso operativo se limita por organización, ubicación y rol. Los secretos de canales se almacenan cifrados y nunca deben mostrarse en interfaces públicas.',
        },
        {
          heading: 'Desarrollo y operación',
          body: 'Los cambios pasan por análisis estático, pruebas de reglas y contratos, revisión de dependencias y despliegues graduales. Los registros de operación deben omitir secretos y datos personales innecesarios.',
        },
        {
          heading: 'Reportar una vulnerabilidad',
          body: 'Envía un reporte privado a security@ordenai.cloud con pasos de reproducción e impacto. No publiques datos de terceros y concede tiempo razonable para investigar y corregir.',
        },
      ],
    },
    status: {
      eyebrow: 'Estado del servicio',
      title: 'Comunicación transparente de disponibilidad',
      intro:
        'Esta página es el punto público para avisos operativos de OrdenAI. No representa una promesa contractual de disponibilidad.',
      updated: 'Actualizado el 25 de julio de 2026',
      sections: [
        {
          heading: 'Avisos actuales',
          body: 'No hay un aviso activo publicado en esta página. Si observas un problema, contacta a support@ordenai.cloud con la hora, la ruta y el identificador de solicitud cuando esté disponible.',
        },
        {
          heading: 'Cómo comunicamos incidentes',
          body: 'Los incidentes confirmados se publicarán con alcance, mitigación y recuperación. Después de un incidente importante compartiremos acciones preventivas sin revelar detalles que debiliten la seguridad.',
        },
      ],
    },
  },
  en: {
    privacy: {
      eyebrow: 'Privacy',
      title: 'Your information deserves responsible handling',
      intro:
        'This notice explains what OrdenAI processes, why it is used, and the choices available to food businesses and their customers.',
      updated: 'Updated July 25, 2026',
      sections: [
        {
          heading: 'Information we process',
          body: 'We process account and business configuration, products, orders, operational records and integrations. Customer data may include a name, phone number, preferences and details needed to fulfil an order.',
        },
        {
          heading: 'How we use it',
          body: 'We use information to authenticate users, operate ordering flows, provide reports, protect the service, investigate incidents and answer support requests. We do not sell personal information.',
        },
        {
          heading: 'Retention and control',
          body: 'Each business is responsible for an appropriate customer retention period. People may request access, correction, export or deletion through the business that collected their data or by contacting support.',
        },
        {
          heading: 'Providers and transfers',
          body: 'OrdenAI uses infrastructure, authentication, messaging and AI providers only to deliver the service. Location and regional availability depend on the configured service; we do not claim regional residency where it is not enabled.',
        },
      ],
    },
    terms: {
      eyebrow: 'Terms',
      title: 'Clear rules for using OrdenAI',
      intro:
        'These terms set the basic responsibilities for using the OrdenAI sandbox and beta service.',
      updated: 'Updated July 25, 2026',
      sections: [
        {
          heading: 'Sandbox and beta service',
          body: 'The sandbox is simulated and needs no card. Verified workspaces use a beta service subject to fair-use and availability limits. This is not a free-forever promise; any future commercial terms will be communicated before they apply.',
        },
        {
          heading: 'Business responsibility',
          body: 'The business remains responsible for its menu, prices, taxes, availability, allergens, customer service and legal compliance. Orders must be reviewed before preparation or collection.',
        },
        {
          heading: 'External payments',
          body: 'OrdenAI may share third-party hosted payment links, but opening a link does not confirm payment. The business must verify provider confirmation before marking an order paid.',
        },
        {
          heading: 'Acceptable use',
          body: 'You may not abuse the service, compromise accounts, submit unlawful content, access another business, or use automation for harassment or unsolicited messages.',
        },
      ],
    },
    accessibility: {
      eyebrow: 'Accessibility',
      title: 'A service more people can use',
      intro:
        'We work to make ordering and operational flows perceivable, understandable and usable with a range of assistive technologies.',
      updated: 'Updated July 25, 2026',
      sections: [
        {
          heading: 'Our target',
          body: 'We use WCAG 2.2 Level AA as our reference, including keyboard navigation, visible focus, contrast, zoom, alternative text, reduced motion and screen-reader compatibility.',
        },
        {
          heading: 'Devices and sizes',
          body: 'We test from 320 px phones through tablets, desktops and kitchen displays. Primary controls provide touch targets of at least 44 by 44 pixels.',
        },
        {
          heading: 'Request assistance',
          body: 'If a barrier prevents you from completing a task, email support@ordenai.cloud with the page, device and assistive technology involved. We will prioritize an accessible alternative.',
        },
      ],
    },
    security: {
      eyebrow: 'Security',
      title: 'Layered protection for every business',
      intro:
        'OrdenAI applies technical and operational controls to separate organizations, protect credentials and reduce abuse.',
      updated: 'Updated July 25, 2026',
      sections: [
        {
          heading: 'Access and isolation',
          body: 'Accounts authenticate through Firebase and operational access is limited by organization, location and role. Channel secrets are encrypted and must never appear in public interfaces.',
        },
        {
          heading: 'Development and operations',
          body: 'Changes pass static analysis, rules and contract tests, dependency review and gradual deployment. Operational logs should omit secrets and unnecessary personal data.',
        },
        {
          heading: 'Report a vulnerability',
          body: 'Send a private report to security@ordenai.cloud with reproduction steps and impact. Do not disclose third-party data and allow reasonable time to investigate and remediate.',
        },
      ],
    },
    status: {
      eyebrow: 'Service status',
      title: 'Transparent availability communication',
      intro:
        'This is the public location for OrdenAI operational notices. It is not a contractual uptime promise.',
      updated: 'Updated July 25, 2026',
      sections: [
        {
          heading: 'Current notices',
          body: 'There is no active notice published on this page. If you observe a problem, contact support@ordenai.cloud with the time, route and request identifier when available.',
        },
        {
          heading: 'How incidents are communicated',
          body: 'Confirmed incidents will be updated with scope, mitigation and recovery. After a major incident, we will share preventive actions without publishing details that weaken security.',
        },
      ],
    },
  },
};

export default function LegalPage({ kind }: LegalPageProps) {
  const { i18n } = useTranslation();
  const content = CONTENT[i18n.language.startsWith('es') ? 'es' : 'en'][kind];

  return (
    <div className="public-document-shell">
      <header className="public-document-header">
        <Link to="/" className="public-document-brand" aria-label="OrdenAI home">
          <UtensilsCrossed aria-hidden="true" />
          <span>OrdenAI</span>
        </Link>
        <LanguageSwitcher />
      </header>

      <main id="main-content" tabIndex={-1} className="public-document-main">
        <Link to="/" className="public-document-back">
          <ArrowLeft size={18} aria-hidden="true" />
          {i18n.language.startsWith('es') ? 'Volver al inicio' : 'Back to home'}
        </Link>
        <div className="public-document-eyebrow">
          <ShieldCheck size={18} aria-hidden="true" />
          {content.eyebrow}
        </div>
        <h1>{content.title}</h1>
        <p className="public-document-lead">{content.intro}</p>
        <p className="public-document-updated">{content.updated}</p>

        <div className="public-document-sections">
          {content.sections.map((section) => (
            <section key={section.heading}>
              <h2>{section.heading}</h2>
              <p>{section.body}</p>
            </section>
          ))}
        </div>

        <aside className="public-document-contact" aria-label="Contact">
          <strong>
            {i18n.language.startsWith('es')
              ? '¿Necesitas ayuda?'
              : 'Need help?'}
          </strong>
          <a href="mailto:support@ordenai.cloud">support@ordenai.cloud</a>
        </aside>
      </main>
    </div>
  );
}
