const express = require('express');
const axios = require('axios');
const app = express();
app.use(express.json());

const TIENDA_SHOPIFY = process.env.SHOPIFY_STORE;
const TOKEN_SHOPIFY  = process.env.SHOPIFY_TOKEN;
const CLAVE_SECRETA  = process.env.SECRET_KEY;

const shopify = axios.create({
  baseURL: `https://${TIENDA_SHOPIFY}/admin/api/2024-01`,
  headers: {
    'X-Shopify-Access-Token': TOKEN_SHOPIFY,
    'Content-Type': 'application/json'
  }
});

async function buscarProducto(nombreProducto) {
  try {
    const respuesta = await shopify.get(
      `/products.json?title=${encodeURIComponent(nombreProducto)}&limit=5`
    );
    const productos = respuesta.data.products;
    if (productos.length > 0) {
      const primero = productos[0];
      return {
        encontrado: true,
        variant_id: primero.variants[0].id,
        precio: primero.variants[0].price,
        titulo: primero.title
      };
    }
    return { encontrado: false };
  } catch (error) {
    console.error('Error al buscar producto:', error.message);
    return { encontrado: false };
  }
}

async function esPedidoDuplicado(telefono) {
  try {
    const respuesta = await shopify.get('/draft_orders.json?status=open&limit=50');
    const hace2Horas = new Date(Date.now() - 2 * 60 * 60 * 1000);
    return respuesta.data.draft_orders.some(pedido =>
      pedido.note?.includes(telefono) &&
      new Date(pedido.created_at) > hace2Horas
    );
  } catch (error) {
    console.error('Error al verificar duplicados:', error.message);
    return false;
  }
}

app.post('/webhook/chatfuel', async (req, res) => {
  if (req.headers['x-api-key'] !== CLAVE_SECRETA) {
    return res.status(401).json({ messages: [{ text: '❌ Acceso no autorizado.' }] });
  }

  const { nombre, telefono, ciudad, barrio, direccion, referencia,
          producto, cantidad, metodo_pago, canal, observaciones } = req.body;

  if (!nombre || !telefono || !producto || !cantidad) {
    return res.status(400).json({
      messages: [{ text: '⚠️ Faltan datos obligatorios: nombre, teléfono, producto o cantidad.' }]
    });
  }

  try {
    if (await esPedidoDuplicado(telefono)) {
      return res.json({
        messages: [{ text: '⚠️ Ya existe un pedido reciente con este número. Un asesor lo revisará pronto.' }]
      });
    }

    const productoEncontrado = await buscarProducto(producto);

    const articulo = productoEncontrado.encontrado
      ? { variant_id: productoEncontrado.variant_id, quantity: parseInt(cantidad) }
      : { title: `⚠️ PRODUCTO NO ENCONTRADO: ${producto}`, quantity: parseInt(cantidad), price: '0.00', requires_shipping: true };

    const estadoProducto = productoEncontrado.encontrado
      ? `✅ Producto verificado: ${productoEncontrado.titulo} — Precio: $${productoEncontrado.precio}`
      : `⚠️ PRODUCTO NO ENCONTRADO — Requiere revisión manual`;

    const borrador = {
      draft_order: {
        line_items: [articulo],
        shipping_address: {
          first_name: nombre.split(' ')[0] || nombre,
          last_name: nombre.split(' ').slice(1).join(' ') || '-',
          address1: direccion || 'No especificada',
          address2: `Barrio: ${barrio || '-'} | Referencia: ${referencia || '-'}`,
          city: ciudad || 'No especificada',
          country: 'CO',
          phone: telefono
        },
        note: `
📦 PEDIDO RECIBIDO DESDE CHAT
─────────────────────────────
👤 Nombre: ${nombre}
📞 Teléfono: ${telefono}
🏙️ Ciudad: ${ciudad || '-'}
🏘️ Barrio: ${barrio || '-'}
📍 Dirección: ${direccion || '-'}
🔖 Referencia: ${referencia || '-'}
─────────────────────────────
🛒 Producto: ${producto}
📊 Cantidad: ${cantidad}
${estadoProducto}
─────────────────────────────
💳 Método de pago: ${metodo_pago || '-'}
📱 Canal: ${canal || 'No especificado'}
📝 Observaciones: ${observaciones || 'Ninguna'}
📅 Fecha: ${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })}
        `.trim(),
        tags: `chatfuel, ${canal || 'chat'}, revision-manual`,
        note_attributes: [
          { name: 'Canal de origen',     value: canal || 'chat' },
          { name: 'Método de pago',      value: metodo_pago || '-' },
          { name: 'Barrio',              value: barrio || '-' },
          { name: 'Referencia',          value: referencia || '-' },
          { name: 'Observaciones',       value: observaciones || '-' },
          { name: 'Producto solicitado', value: producto },
          { name: 'Cantidad solicitada', value: String(cantidad) },
          { name: 'Producto verificado', value: productoEncontrado.encontrado ? 'Sí' : 'No — revisar' }
        ]
      }
    };

    await shopify.post('/draft_orders.json', borrador);

    const mensajeCliente = productoEncontrado.encontrado
      ? '✅ ¡Tu pedido fue registrado! Un asesor te contactará pronto para confirmar la entrega.'
      : '✅ Tu pedido fue registrado. Un asesor verificará disponibilidad y te contactará pronto.';

    res.json({ messages: [{ text: mensajeCliente }] });

  } catch (error) {
    console.error('Error:', error.response?.data || error.message);
    res.status(500).json({
      messages: [{ text: '❌ Error al registrar el pedido. Por favor intenta de nuevo.' }]
    });
  }
});

app.get('/', (req, res) => {
  res.send('✅ Vita Natura — Integración Chatfuel activa');
});

app.listen(process.env.PORT || 3000, () => {
  console.log('🚀 Servidor iniciado en puerto', process.env.PORT || 3000);
});
