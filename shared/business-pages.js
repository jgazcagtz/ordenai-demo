import { BUSINESS_ROUTES } from './businessRoutes.js';
const CONTENT = {
  'es:grocery': {
    heading: 'La tiendita de tu colonia, lista para recibir pedidos',
    intro: 'OrdenAI ayuda a una tienda de abarrotes a publicar sus productos, recibir pedidos web y de mostrador y registrar existencias y cobros. Cada presentación conserva su identidad: una Coca-Cola de 600 ml y una de 2 litros son productos distintos, aunque compartan marca.',
    sections: [
      { heading: 'Del anaquel al catálogo', body: 'Carga el nombre, precio y presentación de cada producto. Usa un SKU o código de barras para reconocerlo al buscarlo o importarlo otra vez. Puedes empezar con productos empacados, como leche, galletas, bebidas y artículos de limpieza, y elegir qué productos llevan control de inventario.', bullets: ['Cada tamaño o presentación puede tener precio y existencias propios.', 'Revisa los cambios de precio antes de publicar el catálogo.', 'El cliente puede buscar, elegir cantidades y revisar su canasta sin conversar con una IA.'] },
      { heading: 'Pedidos claros para recoger o entregar', body: 'El cliente revisa el total calculado con los precios publicados antes de enviar su pedido. La tienda confirma la disponibilidad y coordina el surtido. Recibir una solicitud no equivale a reservar mercancía ni a cobrarla: el estado del pedido y el registro del pago cumplen funciones distintas.', bullets: ['Activa solo las modalidades de entrega que realmente ofreces.', 'Confirma dirección, costo y condiciones de entrega antes de aceptar.', 'Conecta WhatsApp o Telegram desde la configuración cuando tengas listo el canal.'] },
      { heading: 'Efectivo, fiado y envases con su propio registro', body: 'Abre una sesión de caja con el efectivo inicial, registra lo cobrado y compara el efectivo esperado con el contado al cierre. El fiado se asigna a un cliente con un límite autorizado. Los depósitos por envases retornables quedan separados de las ventas para poder devolverlos sin inflar los ingresos.', bullets: ['Registra pagos parciales, efectivo recibido y cambio.', 'Los pagos por transferencia o terminal requieren confirmar el movimiento externo.', 'Una devolución identifica el importe y si la mercancía puede regresar al inventario.'] },
    ],
    faqs: [
      ['¿OrdenAI sirve para una tiendita de abarrotes en México?', 'Sí. El perfil de comercio permite trabajar con catálogo, pedidos, inventario y caja. Configura pesos mexicanos, el idioma y la zona horaria de tu ubicación antes de publicar.'],
      ['¿Necesito WhatsApp para empezar?', 'No. Puedes comenzar con el catálogo web y los pedidos de mostrador. Los canales de mensajería se conectan por separado y requieren su propia configuración.'],
      ['¿El fiado cuenta como dinero cobrado?', 'No. El fiado registra una deuda del cliente. Solo un pago registrado reduce esa deuda y aumenta el importe cobrado. Los depósitos por envases también se muestran por separado.'],
      ['¿Puedo vender productos por kilo?', 'El perfil de venta por peso permite cantidades fraccionarias con su unidad explícita. La cantidad y el precio que acepta el cliente deben corresponder a lo que finalmente se vende; cualquier cambio requiere revisar el total.'],
    ],
  },
  'en:grocery': {
    heading: 'Your neighborhood grocery shop, ready to receive orders',
    intro: 'OrdenAI helps a grocery shop publish products, receive web and counter orders, and record stock and payments. Each package keeps its own identity: a 600 ml bottle and a 2 liter bottle are separate products even when they share a brand.',
    sections: [
      { heading: 'From shelf to catalog', body: 'Add a name, price and package size for each product. Use a SKU or barcode to find it and recognize it during later imports. Start with packaged goods such as milk, biscuits, drinks and cleaning supplies, then choose which products need inventory tracking.', bullets: ['Each size or package can have its own price and stock.', 'Review price changes before publishing your catalog.', 'Customers can search, choose quantities and review a basket without chatting with AI.'] },
      { heading: 'Clear orders for pickup or delivery', body: 'Customers review a total calculated from published prices before submitting their order. Your shop confirms availability and coordinates fulfillment. A request does not itself reserve stock or collect payment: fulfillment status and payment records serve different purposes.', bullets: ['Enable only the fulfillment methods you offer.', 'Confirm the address, delivery charge and conditions before accepting.', 'Connect WhatsApp or Telegram in settings when the channel is ready.'] },
      { heading: 'Cash, customer credit and returnable containers', body: 'Open a cash session with the starting float, record received payments, and compare expected cash with counted cash at closing. Customer credit is assigned to an identified customer with an authorized limit. Returnable-container deposits are separate from sales so returning a deposit does not distort revenue.', bullets: ['Record partial payments, cash tendered and change.', 'Confirm bank or terminal transactions before recording them.', 'A return identifies the amount and whether goods can be placed back in stock.'] },
    ],
    faqs: [
      ['Can OrdenAI support a Mexican tiendita de abarrotes?', 'Yes. The retail profile provides catalog, order, stock and cash workflows. Set the location currency, language and time zone before publishing.'],
      ['Do I need WhatsApp to get started?', 'No. Start with a web catalog and counter orders. Messaging channels are connected separately and require their own setup.'],
      ['Does customer credit count as collected money?', 'No. Customer credit records a debt. A recorded payment reduces that debt and increases collections. Returnable-container deposits are tracked separately too.'],
      ['Can I sell by weight?', 'The weighted retail profile supports fractional quantities with explicit units. The quantity and price accepted by the customer must match the final sale; changes require a reviewed total.'],
    ],
  },
  'es:retail': {
    heading: 'Un catálogo que ayuda a vender y organizar tu comercio',
    intro: 'Papelerías, tiendas de mascotas, boutiques de productos y comercios de barrio comparten una necesidad: identificar bien lo que venden y convertir una consulta en un pedido claro. OrdenAI reúne el catálogo publicado, los pedidos, las existencias y el registro de cobros por ubicación.',
    sections: [
      { heading: 'Elige productos que se puedan pedir con claridad', body: 'Una papelería puede distinguir cuadernos por tamaño y número de hojas. Una tienda de mascotas puede separar cada alimento por marca, especie y peso del empaque. Los productos con varias presentaciones deben tener su propia identidad para evitar que un nombre parecido termine en el pedido equivocado.', bullets: ['Usa SKU, código de barras, marca y presentación cuando aporten claridad.', 'Organiza categorías para encontrar productos desde un teléfono.', 'Mantén precios y disponibilidad bajo revisión del negocio.'] },
      { heading: 'Atiende consultas sin perder el control del pedido', body: 'El catálogo permite comprar mediante botones y canasta. La IA puede ayudar a encontrar productos, pero una elección ambigua requiere aclaración. El cliente revisa las cantidades, opciones y total antes de confirmar; el equipo recibe un pedido que puede aceptar y surtir.', bullets: ['Comparte el enlace del catálogo en tus canales habituales.', 'Distingue una solicitud pendiente de una venta ya aceptada.', 'Cada ubicación conserva su catálogo operativo y sus permisos de equipo.'] },
      { heading: 'Adapta el flujo al tipo de negocio', body: 'El perfil comercial prioriza pedidos, catálogo, inventario, clientes y caja. Los restaurantes conservan cocina y mesas. Los negocios de servicios disponen de solicitudes y cotizaciones; no deben prometer citas automáticas ni disponibilidad de personal a partir de una simple consulta.', bullets: ['Tiendas de mascotas: identifica con precisión marca y tamaño del producto.', 'Papelerías: ofrece materiales y paquetes con existencias propias.', 'Florerías: define productos y entregas que puedas confirmar; acuerda cambios antes de cobrar.'] },
    ],
    faqs: [
      ['¿Qué negocios se benefician más?', 'Comercios que venden productos identificables y reciben consultas o pedidos por teléfono, web o mensajería: abarrotes, papelerías, tiendas de mascotas y florerías con un catálogo definido.'],
      ['¿Puedo reutilizar una importación de productos?', 'Sí. Revisa la vista previa y usa identificadores estables, como SKU o código de barras, para elegir qué productos crear y cuáles actualizar. Revisa el resultado antes de publicar.'],
      ['¿OrdenAI confirma automáticamente una transferencia?', 'No. El registro manual de una transferencia o pago por terminal requiere que el operador confirme el movimiento en su banco o terminal. Compartir un enlace de pago no prueba un cobro.'],
    ],
  },
  'en:retail': {
    heading: 'A catalog that helps you sell and run your local shop',
    intro: 'Stationery shops, pet stores, product boutiques and neighborhood retailers share a need: identify what they sell and turn a customer inquiry into a clear order. OrdenAI brings the published catalog, orders, stock and payment records together for each location.',
    sections: [
      { heading: 'Make each product easy to identify', body: 'A stationery shop can distinguish notebooks by size and page count. A pet shop can separate food by brand, animal and package weight. Different packages need their own product identities so a similar name does not result in the wrong item being ordered.', bullets: ['Use SKU, barcode, brand and package size where they add clarity.', 'Organize categories so products are easy to find on a phone.', 'Keep prices and availability under the business owner’s review.'] },
      { heading: 'Answer inquiries while keeping orders clear', body: 'Customers can use product buttons and a basket. AI can help find products, while ambiguous choices need clarification. The customer reviews quantities, options and totals before confirming; the team receives an order it can accept and fulfill.', bullets: ['Share your catalog link through your usual channels.', 'Distinguish a pending request from an accepted sale.', 'Each location retains its operational catalog and staff permissions.'] },
      { heading: 'Match the workflow to your business', body: 'Retail profiles prioritize orders, catalog, inventory, customers and cash. Restaurants retain kitchen and table workflows. Service businesses can manage inquiries and quotes; an inquiry does not promise an automatic appointment or staff availability.', bullets: ['Pet shops: clearly identify brands and package sizes.', 'Stationery shops: offer supplies and bundles with their own stock.', 'Florists: offer products and delivery arrangements you can confirm, and agree on changes before collecting.'] },
    ],
    faqs: [
      ['Which businesses benefit most?', 'Shops selling identifiable products and receiving inquiries or orders through phone, web or messaging: grocery shops, stationery stores, pet shops and florists with a defined catalog.'],
      ['Can I reuse a product import?', 'Yes. Review the preview and use stable identifiers such as SKU or barcode to choose which products to create and which to update. Review the result before publishing.'],
      ['Does OrdenAI automatically confirm bank transfers?', 'No. Manual transfer and card-terminal records require an operator to confirm the transaction with the bank or terminal. Sharing a payment link does not prove collection.'],
    ],
  },
  'es:restaurant': {
    heading: 'Del menú publicado a un pedido que tu equipo puede preparar',
    intro: 'OrdenAI reúne pedidos web y de los canales de mensajería que conectes. El restaurante conserva el control sobre el menú, sus opciones, disponibilidad y preparación. El cliente revisa un total calculado por el sistema antes de confirmar.',
    sections: [
      { heading: 'Un menú publicado con opciones claras', body: 'Publica categorías, productos y modificadores para que el cliente elija la presentación y extras correctos. Los cambios en borrador se revisan antes de reemplazar el menú publicado. Esto permite preparar actualizaciones sin mostrar al cliente precios diferentes de los usados al crear el pedido.', bullets: ['Revisa nombres, precios, impuestos y disponibilidad.', 'Usa opciones explícitas para tamaños, extras y preparaciones.', 'Comparte un enlace estable que el cliente pueda abrir desde el teléfono.'] },
      { heading: 'Coordina recepción, cocina y entrega', body: 'El perfil de restaurante conserva la operación de cocina, mesas y reservas donde estén habilitadas. Un pedido recibido pasa por la confirmación del negocio y los estados de preparación correspondientes. Los canales comparten el catálogo aprobado para reducir diferencias entre web y mensajería.', bullets: ['Revisa y acepta pedidos desde el panel del equipo.', 'Mantén visibles los estados de preparación y entrega.', 'Configura cada canal y ubicación con sus permisos correspondientes.'] },
      { heading: 'Conecta inventario y cobros con la operación', body: 'Los productos pueden descontar existencias directas o ingredientes mediante recetas, según su configuración. Los movimientos conservan cantidades y costo registrado. La caja distingue lo vendido, lo cobrado y lo pendiente, y las devoluciones registran su efecto financiero y de inventario.', bullets: ['Mantén recetas y existencias actualizadas antes de aceptar pedidos.', 'Registra el cobro aparte del estado de preparación.', 'Revisa devoluciones y cierre de caja con el responsable autorizado.'] },
    ],
    faqs: [
      ['¿También sirve para cafeterías y panaderías?', 'Sí. Pueden usar el perfil de restaurante para productos preparados, opciones y cocina, o un perfil comercial cuando su operación sea principalmente venta de productos empacados.'],
      ['¿El menú web y WhatsApp usan los mismos precios?', 'Los canales habilitados consultan el catálogo publicado. Un cambio de precio necesita publicarse, y una cotización que quedó desactualizada debe revisarse antes de confirmar.'],
      ['¿Qué ocurre cuando no hay un producto?', 'El negocio mantiene la disponibilidad y revisa el pedido antes de aceptarlo. Si hace falta sustituir un producto o cambiar una cantidad, el cliente debe revisar la nueva propuesta y su total.'],
    ],
  },
  'en:restaurant': {
    heading: 'From published menu to an order your team can prepare',
    intro: 'OrdenAI brings together web orders and the messaging channels you connect. Your restaurant controls its menu, options, availability and preparation. Customers review a system-calculated total before confirming.',
    sections: [
      { heading: 'A published menu with clear choices', body: 'Publish categories, products and modifiers so customers select the right size and extras. Review draft changes before replacing the published menu. This lets you prepare updates without showing a price that differs from the one used to create the order.', bullets: ['Review names, prices, taxes and availability.', 'Use explicit options for sizes, extras and preparations.', 'Share a stable link customers can open on their phones.'] },
      { heading: 'Coordinate receiving, kitchen and fulfillment', body: 'The restaurant profile retains kitchen, table and reservation workflows where enabled. Incoming orders move through business confirmation and the appropriate preparation states. Enabled channels share the approved catalog to reduce differences between web and messaging.', bullets: ['Review and accept orders in the team workspace.', 'Keep preparation and fulfillment states visible.', 'Configure each channel and location with appropriate permissions.'] },
      { heading: 'Connect inventory and payments to operations', body: 'Products can consume direct stock or recipe ingredients according to their setup. Movements retain quantities and recorded costs. Cash workflows distinguish sales, received payments and outstanding amounts, while returns record their financial and inventory effects.', bullets: ['Keep recipes and stock current before accepting orders.', 'Record collection separately from preparation status.', 'Review refunds and cash closing with an authorized manager.'] },
    ],
    faqs: [
      ['Does this also work for cafés and bakeries?', 'Yes. Use the restaurant profile for prepared items, options and kitchen workflows, or a retail profile when the business primarily sells packaged products.'],
      ['Do the web menu and WhatsApp use the same prices?', 'Enabled channels use the published catalog. Price changes must be published, and an outdated quote must be reviewed before confirmation.'],
      ['What happens when an item is unavailable?', 'The business maintains availability and reviews the order before accepting it. If an item or quantity changes, the customer needs to review the revised proposal and total.'],
    ],
  },
};
export const BUSINESS_PAGES = BUSINESS_ROUTES.map(route => ({ ...route, ...CONTENT[`${route.language}:${route.key}`] }));
export function getBusinessPage(path) { return BUSINESS_PAGES.find(page => page.path === path); }
