# OrdenAI — Guía de Despliegue

**Última Actualización**: Abril 2026 — UI/UX Overhaul & Rebranding

## Pre-requisitos
- Node.js 18+
- Cuenta de Vercel
- Proyecto Firebase configurado
- API Key de DeepSeek (opcional, usa mock data sin ella)

## Variables de Entorno (Vercel)

### Firebase (Frontend — prefijo VITE_)
```
VITE_FIREBASE_API_KEY=tu-api-key
VITE_FIREBASE_AUTH_DOMAIN=tu-proyecto.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=tu-proyecto
VITE_FIREBASE_STORAGE_BUCKET=tu-proyecto.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=tu-sender-id
VITE_FIREBASE_APP_ID=tu-app-id
```

### API (Server-side)
```
DEEPSEEK_API_KEY=tu-deepseek-key
```

> **NOTA**: Si no se configuran las variables `VITE_FIREBASE_*`, el sistema usa valores fallback hardcodeados. Se recomienda siempre configurar las variables de entorno en Vercel.

## Despliegue

### GitHub → Vercel (Automático)
1. Push a `main` branch
2. Vercel detecta cambios y despliega automáticamente
3. Variables de entorno ya configuradas en Vercel Dashboard

### Manual
```bash
npm install
npm run build    # Genera dist/
vercel deploy    # Despliega a Vercel
```

## Arquitectura y Despliegue de Assets
Desde la refactorización arquitectónica (Premium):
- El empaquetado de producción usa `React.lazy` y `Suspense`, lo que genera múltiples asíncronos o "chunks" en el directorio `dist/assets/`.
- El Bundle ahora incluye las librerías `recharts`, `lucide-react` y dependencias gráficas. Durante `npm run build`, la optimización del bundler de Vite fragmenta estas de manera eficiente para reducir el TTI (Time To Interactive).
- El tiempo de carga inicial (`LCP`) y el bloqueo de hilo principal están optimizados, asegurando que `src/App.tsx` delegue la red renderizando los límites de fallo globales (`ErrorBoundary.tsx`).

## CORS
- `vercel.json` restringe `Access-Control-Allow-Origin` a `https://ordenai.cloud`
- Para desarrollo local, el dev server de Vite proxea automáticamente las llamadas `/api/*`

## Post-Despliegue
1. Verificar que las funciones serverless responden en `/api/deepseek`, `/api/telegram`, `/api/scraper`
2. Verificar flujo de autenticación y carga perezosa de **Recharts** y componentes pesados
3. Confirmar que roles de Firestore se leen correctamente desde `users/{uid}`

## Notas Importantes
- La función `api/deepseek.js` soporta 11 modos AI: `menu_generation`, `analytics_insights`, `inventory_suggestions`, `daily_summary`, `customer_insights`, `smart_pricing`, `menu_optimizer`, `expense_analyzer`, `order_parsing`, `chatbot_response`, `agent_response`
- Las operaciones batch (productos, pedidos) usan conteo post-commit para reportar éxito/fallo preciso
- **Soporte Multilingüe (i18n):** El bundle exporta 5 diccionarios base nativos (ES, EN, FR, ZH, KO). `react-i18next` los carga en tiempo de ejecución. Verificar que la configuración de Vercel (Locale/Timezone) no interfiera con el `fallbackLng: 'es'`, ya que el Español es el principal pilar para los procesos de fallbacks locales y para el prompt del DeepSeek API.
- **UI/UX Overhaul**: Se migró de una versión estática a un Premium Dashboard Pitch Black. Las clases de utilidades `.bento-card` y `.premium-glass` están cargadas por defecto en el `index.css`. Maneje con precaución override properties en Tailwind config custom.
- **CSS Architecture (Abril 2026)**: `theme.css` es la fuente única de verdad para tokens de tema. No definir `--bg-primary` ni `--text-primary` en `index.css` dark mode — delegado a `theme.css`. El selector global `button {}` ya NO aplica fondo naranja; use `.btn-filled` para CTAs.
- **Assets externos eliminados**: `noise.svg` y `transparenttextures.com` removidos. No depender de CDNs de texturas externas.
- **Post-Deploy Visual Check**: Después de desplegar, verificar dark mode en Login, SignUp, y BuildChatbotPage — anteriormente tenían `background: 'white'` hardcodeado. Ahora usan `var(--card-bg)`.
- **Logo unificado (Abril 2026)**: Verificar que TODAS las páginas (Landing, Login, SignUp, Dashboard sidebar, Layout) muestren el icono `UtensilsCrossed` + "OrdenAI". Ya no existe referencia a "HolaOrden™" ni íconos inconsistentes (`ChefHat`, `Sparkles` como logo).
- **Rebranding Agentic AI (Abril 2026)**: Ruta `/build-chatbot` redirige a `/build-agent`. Ruta `/owner/chatbot` redirige a `/owner/agent`. Sidebar muestra "AI Agent" en lugar de "Chatbot". Firebase collections internas (`chatbotConfigs`) NO fueron renombradas para mantener compatibilidad de datos.
- **Contraste de botones CTA**: La regla `.bg-gradient-to-r { background-clip: text }` fue corregida. Verificar que botones con `text-white` en gradientes naranja sean legibles en ambos temas.
- **Auditoría de Legibilidad (Abril 2026)**: Los botones principales de conversión en flujos (`LandingPage`, `SignUp`, `Login`) fueron refactorizados a `bg-orange-700` (Light Mode) garantizando ratio WCAG AA, y `bg-orange-500` con `text-slate-950` (Dark Mode) para una calidad superior SaaS. Aplicado también al `AgentWidget`.
- **Fix definitivo botón "Registrarse" (Abril 2026)**: El botón de signup en la nav de `LandingPage.tsx` usa **inline styles** (`style={{ backgroundColor }}`) en vez de clases Tailwind, porque la regla global `button { background-color: transparent }` en `index.css` anulaba las utilidades `bg-orange-*`. Verificar visualmente en light mode que el botón sea naranja sólido con texto blanco.
