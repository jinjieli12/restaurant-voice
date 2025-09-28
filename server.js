// Restaurant Ordering (Voice + GUI)
const express = require('express');
const session = require('express-session');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 8000;
const TAX_RATE = 0.06; // PA 6%

app.use(express.json());
app.use(session({ secret: 'dev-secret-change-me', resave: false, saveUninitialized: true }));
app.use(express.static(path.join(__dirname, 'public')));

// -------- Menu ----------
const MENU = [
  // Burgers
  { id: 'burger-classic', name: 'Classic Burger', category: 'Burgers', price: 9.99,
    ingredients: ['Beef patty','Lettuce','Tomato','Onion','Pickles','Burger sauce','Sesame bun'],
    allergens: ['Gluten','Sesame'] },
  { id: 'burger-cheese', name: 'Cheeseburger', category: 'Burgers', price: 10.49,
    ingredients: ['Beef patty','Cheddar cheese','Lettuce','Tomato','Onion','Pickles','Burger sauce','Sesame bun'],
    allergens: ['Gluten','Dairy','Sesame'] },
  { id: 'burger-veggie', name: 'Veggie Burger', category: 'Burgers', price: 9.49,
    ingredients: ['Plant-based patty','Lettuce','Tomato','Onion','Avocado','Vegan mayo','Whole wheat bun'],
    allergens: ['Gluten'] },

  // Pizza
  { id: 'pizza-pepperoni', name: 'Pepperoni Pizza', category: 'Pizza', price: 16.00,
    ingredients: ['Mozzarella','Pepperoni','Tomato sauce','Oregano','Olive oil'],
    allergens: ['Gluten','Dairy'] },
  { id: 'pizza-cheese', name: 'Cheese Pizza', category: 'Pizza', price: 14.50,
    ingredients: ['Mozzarella','Tomato sauce','Oregano','Olive oil'],
    allergens: ['Gluten','Dairy'] },

  // Salads
  { id: 'salad-caesar', name: 'Caesar Salad', category: 'Salads', price: 8.99,
    ingredients: ['Romaine','Parmesan','Croutons','Caesar dressing'],
    allergens: ['Gluten','Dairy','Egg'] },

  // Drinks
  { id: 'drink-cola', name: 'Cola', category: 'Drinks', price: 2.50, ingredients: [], allergens: [], allowRemovals: false, aliases: ['coke','coca cola','coca-cola'] },
  { id: 'drink-icedtea', name: 'Iced Tea', category: 'Drinks', price: 2.25, ingredients: [], allergens: [], allowRemovals: false, aliases: ['ice tea','iced tea'] },
];

// ---------- Helpers ----------
function normalize(s){ return String(s||'').toLowerCase().replace(/[^a-z0-9\s\-]/g,' ').replace(/\s+/g,' ').trim(); }
function ensureCart(req){ if(!req.session.cart) req.session.cart=[]; return req.session.cart; }
function ensureOrder(req){ if(!req.session.order) req.session.order={}; return req.session.order; }
function genId(){ return Math.random().toString(36).slice(2,10).toUpperCase(); }
function newLineId(){ return 'ln_' + Math.random().toString(36).slice(2,10); }
function uniqSorted(arr=[]){ return [...new Set(arr.map(s=>normalize(s)))].filter(Boolean).sort(); }
function sameRemoved(a=[],b=[]){ const A=uniqSorted(a),B=uniqSorted(b); return A.length===B.length && A.every((x,i)=>x===B[i]); }

function cartTotals(cart){
  const subtotal = cart.reduce((s,i)=> s + i.price*i.qty, 0);
  const tax = +(subtotal * TAX_RATE).toFixed(2);
  const total = +(subtotal + tax).toFixed(2);
  return { subtotal:+subtotal.toFixed(2), tax, total, taxRate: TAX_RATE };
}
function groupMenuByCategory(){
  const out = {};
  for(const item of MENU){
    if(!out[item.category]) out[item.category]=[];
    out[item.category].push(item);
  }
  return out;
}
function findBestMenuMatch(text){
  const n = normalize(text);
  if (!n) return null;
  const tokens = n.split(' ').filter(t => t && !['a','an','the'].includes(t));
  let best = null, scoreBest = -1;
  for (const it of MENU) {
    const candidates = [normalize(it.name), ...((it.aliases || []).map(normalize))];
    for (const cand of candidates) {
      let score = 0;
      if (cand === n) score += 6;
      if (cand.includes(n)) score += 4;
      for (const tok of tokens) if (cand.includes(tok)) score += 1;
      if (score > scoreBest) { scoreBest = score; best = it; }
    }
  }
  return scoreBest >= 2 ? best : null;
}

// ---------- Paid extras ----------
const EXTRAS = {
  Burgers: [
    { name: 'extra cheese', price: 0.75 },
    { name: 'bacon',        price: 1.25 },
    { name: 'avocado',      price: 1.00 },
    { name: 'extra patty',  price: 2.50 },
  ],
  Pizza: [
    { name: 'extra cheese',    price: 1.00 },
    { name: 'extra pepperoni', price: 1.25 },
    { name: 'mushrooms',       price: 1.00 },
    { name: 'olives',          price: 0.75 },
  ],
  Salads: [
    { name: 'add chicken',    price: 2.00 },
    { name: 'avocado',        price: 1.00 },
    { name: 'extra dressing', price: 0.50 },
  ],
  Drinks: [
    { name: 'lemon',          price: 0.25 }
  ]
};
function extrasForItem(item){ return EXTRAS[item.category] || []; }
function validateExtras(item, extrasNames = []) {
  const wanted = (extrasNames || []).map(x => normalize(x));
  if (!wanted.length) return [];
  const catalog = extrasForItem(item).map(e => ({ ...e, _n: normalize(e.name) }));
  const picked = [];
  for (const w of wanted) {
    const found = catalog.find(e => e._n === w);
    if (found) picked.push({ name: found.name, price: +found.price });
  }
  return picked;
}
function sameExtras(a = [], b = []) {
  const A = [...(a||[])].map(e => normalize(e.name)).sort();
  const B = [...(b||[])].map(e => normalize(e.name)).sort();
  return A.length === B.length && A.every((x, i) => x === B[i]);
}

// ---------- API: Menu ----------
app.get('/api/menu', (req,res)=> res.json({ categories: groupMenuByCategory() }));
app.get('/api/item/:id', (req,res)=>{
  const item = MENU.find(i=>i.id===req.params.id);
  if(!item) return res.status(404).json({ error:'Item not found' });
  res.json({ ...item, extras: extrasForItem(item) });
});

// ---------- API: Cart ----------
app.get('/api/cart', (req,res)=> res.json({ cart: ensureCart(req), totals: cartTotals(ensureCart(req)) }));

function addToCart(cart, item, qty, options = {}){
  const removed = uniqSorted(options.removed || []);
  const notes = String(options.notes || '').trim();
  const extras = validateExtras(item, (options.extras || []).map(e => typeof e === 'string' ? e : e.name));
  const existing = cart.find(l =>
    l.id===item.id &&
    sameRemoved(l.removed||[], removed) &&
    normalize(l.notes||'')===normalize(notes) &&
    sameExtras(l.extras || [], extras)
  );
  const extrasUnit = extras.reduce((s, e) => s + (+e.price || 0), 0);
  const unitPrice = +(item.price + extrasUnit).toFixed(2);
  if(existing){ existing.qty += qty; return existing; }
  const line = { lineId:newLineId(), id:item.id, name:item.name, price:unitPrice, basePrice:item.price, qty, removed, notes, extras };
  cart.push(line);
  return line;
}
app.post('/api/cart/add', (req,res)=>{
  try{
    const { id, qty=1, removed=[], notes='', extras=[] } = req.body || {};
    const item = MENU.find(i=>i.id===String(id));
    if(!item) return res.status(404).json({ error:'Item not found' });
    const cart = ensureCart(req);
    const nQty = Math.max(1, parseInt(qty,10) || 1);
    const line = addToCart(cart, item, nQty, { removed, notes, extras });
    try { req.session.lastAddedLineId = line?.lineId; } catch {}
    return res.json({ cart, totals: cartTotals(cart) });
  }catch(e){ console.error('POST /api/cart/add', e); res.status(500).json({ error:'Failed to add to cart' }); }
});
app.post('/api/cart/remove', (req,res)=>{
  const { lineId, qty, all } = req.body || {};
  const cart = ensureCart(req);
  const idx = cart.findIndex(l => l.lineId === lineId);
  if(idx === -1) return res.status(404).json({ error:'Line not found' });
  const nQty = qty ? Math.max(1, parseInt(qty,10) || 1) : null;
  if(all || nQty===null || cart[idx].qty <= nQty) cart.splice(idx,1);
  else cart[idx].qty -= nQty;
  res.json({ cart, totals: cartTotals(cart) });
});
app.post('/api/cart/increment', (req,res)=>{
  const { lineId, qty=1 } = req.body || {};
  const cart = ensureCart(req);
  const idx = cart.findIndex(l => l.lineId === lineId);
  if(idx === -1) return res.status(404).json({ error:'Line not found' });
  cart[idx].qty += Math.max(1, parseInt(qty,10) || 1);
  res.json({ cart, totals: cartTotals(cart) });
});

// ---------- Chat ----------
app.post('/api/chat', (req, res) => {
  const msg = String((req.body && req.body.message) || '');
  const low = normalize(msg);
  const cart = ensureCart(req);
  const suggestions = [];
  const reply = (text) => res.json({ reply: text, cart, totals: cartTotals(cart), suggestions });

  // Helper: extract ice preference from text
  function extractIceNote(text) {
    const t = ' ' + String(text || '') + ' ';
    if (/\blight\s+ice\b/.test(t)) return 'Light ice';
    if (/\bextra\s+ice\b/.test(t)) return 'Extra ice';
    if (/\b(no|without|hold|minus)\s+ice\b/.test(t)) return 'No ice';
    if (/\bregular\s+ice\b/.test(t)) return ''; // regular = no note
    return '';
  }

  // Greetings
  {
    const greetRe =
      /\b(hi|hello|hey|howdy|yo|greetings)\b|^good (morning|afternoon|evening)\b|(?:what'?s|what s)\s+up\b|\bsup\b|\bhow (?:are|r)\s+(?:you|u)\b/;
    if (greetRe.test(low)) {
      const hour = new Date().getHours();
      const tod = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
      suggestions.push('Show menu', 'Recommend', 'What’s in my cart?');
      return reply(`Hello. Good ${tod}. I can show the menu or recommend something.`);
    }
  }

  // Show menu
  if (/^(?:show )?menu$/.test(low)) {
    suggestions.push('Recommend', 'Checkout');
    return reply('Here is our full menu below.');
  }

  // "What's in ..." | "ingredients of ..."
  if (!/\bcart\b/.test(low)) {
    const patterns = [
      /^(?:what'?s|what is)\s+(?:in|inside)\s+(.+)$/,
      /^what\s+(?:in|inside)\s+(.+)$/,
      /^(?:ingredients?|allergens?)\s+(?:of|for)\s+(.+)$/,
      /^(?:what'?s|what is)\s+inside\s+(.+)$/
    ];
    let nameText = null;
    for (const re of patterns) { const m = low.match(re); if (m) { nameText = (m[1] || '').trim(); break; } }
    if (nameText) {
      nameText = nameText.replace(/^(the|a|an)\s+/, '');
      const item = findBestMenuMatch(nameText);
      if (item) {
        const ingredients = item.ingredients?.length ? item.ingredients.join(', ') : 'No ingredients listed';
        const allergens = item.allergens?.length ? item.allergens.join(', ') : 'None';
        suggestions.push(`Order 1 ${item.name}`, 'Checkout');
        return reply(`${item.name} — Ingredients: ${ingredients}. Allergens: ${allergens}.`);
      }
    }
  }

  // View cart
  const cartIntentRe =
    /^(?:what(?:'|’)?s|what s|what is)\s+in\s+(?:my\s+)?cart$|^(?:show|view|see)\s+(?:my\s+)?cart$|^(?:my\s+)?cart$/;
  if (cartIntentRe.test(low)) {
    if (cart.length === 0) { suggestions.push('Show menu'); return reply('Your cart is empty.'); }
    const lines = cart.map(i => {
      const mod  = i.removed?.length ? ` (no ${i.removed.join(', ')})` : '';
      const xtra = i.extras?.length ? ` + extras: ${i.extras.map(e => `${e.name} ($${(+e.price).toFixed(2)})`).join(', ')}` : '';
      const note = i.notes ? ` — note: ${i.notes}` : '';
      return `• ${i.qty} × ${i.name}${mod}${xtra}${note} ($${i.price.toFixed(2)} each)`;
    }).join('\n');
    const t = cartTotals(cart);
    suggestions.push('Checkout', 'Pay by card', 'Pay on pickup', 'Clear cart');
    return reply(`Your cart:\n${lines}\n\nSubtotal $${t.subtotal} · Tax (${Math.round(TAX_RATE*100)}%) $${t.tax} · Total $${t.total}`);
  }

  // NEW: Clear cart
  if (/^(?:clear|empty|reset)\s*(?:my\s*)?cart$|^(?:clear|empty)$|^(?:remove|delete)\s+all(?: items?)?\s+(?:from\s+)?(?:my\s*)?cart$/.test(low)) {
    if (cart.length === 0) {
      suggestions.push('Show menu', 'Start a new order');
      return reply('Your cart is already empty.');
    }
    cart.length = 0; // clear in place
    suggestions.push('Show menu', 'Start a new order');
    return reply('Your cart has been cleared.');
  }

  // Remove previous (last added) item: "remove", "delete", "undo", "remove 2", "delete last"
  {
    const m = low.match(/^(?:remove|delete|undo)(?:\s+(?:last|previous|prev|item))?(?:\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+))?$/);
    if (m) {
      if (cart.length === 0) {
        suggestions.push('Show menu', 'Start a new order');
        return reply('Your cart is empty.');
      }
      const map = {one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10};
      const qty = m[1] ? (/^\d+$/.test(m[1]) ? Math.max(1, parseInt(m[1],10)) : (map[m[1]]||1)) : 1;

      let idx = -1;
      if (req.session.lastAddedLineId) {
        idx = cart.findIndex(l => l.lineId === req.session.lastAddedLineId);
      }
      if (idx === -1) idx = cart.length - 1;

      const line = cart[idx];
      if (!line) {
        suggestions.push('Show menu', 'What’s in my cart?');
        return reply('I could not find the last item to remove.');
      }

      const removeQty = Math.min(qty, line.qty);
      if (line.qty > removeQty) line.qty -= removeQty;
      else cart.splice(idx, 1);

      // Reset last pointer to the new last item (if any)
      req.session.lastAddedLineId = cart[cart.length - 1]?.lineId || null;

      const t = cartTotals(cart);
      suggestions.push('What’s in my cart?', 'Checkout', 'Keep shopping');
      return reply(`Removed ${removeQty} × ${line.name} from your cart. Subtotal $${t.subtotal} · Tax (${Math.round(TAX_RATE*100)}%) $${t.tax} · Total $${t.total}.`);
    }
  }

  // Recommend
  if (/^(recommend|recommendation|what.*recommend)/.test(low)) {
    suggestions.push('Order 1 Pepperoni Pizza', 'Order 1 Classic Burger', 'Checkout');
    return reply('Our most popular choices are Pepperoni Pizza and Classic Burger. Cola pairs nicely!');
  }

  // Checkout (and bare "pay")
  if (/(^checkout$|check ?out|ready to (check ?out|pay)|proceed to checkout)/.test(low) || /^pay$/.test(low)) {
    if (cart.length === 0) { suggestions.push('Show menu','Recommend'); return reply('Your cart is empty. Add items first.'); }
    const t = cartTotals(cart);
    suggestions.push('Pay by card','Pay on pickup','Keep shopping','Start a new order','Receipt'); // added Receipt
    return reply(`Your total is $${t.total}. How would you like to pay?`);
  }

  // Pay by card synonyms
  if (/\b(pay( by)? (card|credit|debit)|use (my )?(card|credit card|debit card)|credit card|debit card|card)\b/.test(low) && !/\bcart\b/.test(low)) {
    if (cart.length === 0) { suggestions.push('Show menu'); return reply('Your cart is empty. Add items first.'); }
    suggestions.push('Pay by card','Pay on pickup','Keep shopping','Start a new order','Receipt'); // added Receipt
    return reply(`Great — tap “Pay by card” to enter your card details for $${cartTotals(cart).total}.`);
  }

  // Pay on pickup synonyms (pick up, pickup)
  if (/\b(pick[\s-]?up|for pick[\s-]?up|pickup|pay (?:on|at) (?:pick[\s-]?up|store)|pay in store|cash)\b/.test(low)) {
    if (cart.length === 0) { suggestions.push('Show menu'); return reply('Your cart is empty.'); }
    const order = ensureOrder(req);
    order.id = genId();
    order.paymentMethod = 'pickup';
    order.paid = false;
    order.status = 'confirmed';
    const totals = cartTotals(cart);
    order.lastTotal = totals.total;
    order.subtotal = totals.subtotal;
    order.tax = totals.tax;
    order.taxRate = TAX_RATE;
    order.createdAt = Date.now();
    order.items = cart.map(l => ({
      name: l.name, qty: l.qty, unitPrice: l.price, basePrice: l.basePrice,
      removed: l.removed, notes: l.notes, extras: (l.extras||[]).map(e=>({name:e.name, price:+e.price}))
    }));
    cart.length = 0;
    suggestions.push('Receipt','Track my order','Start a new order');
    return reply(`✅ Order ${order.id} placed for pickup. Please pay $${totals.total} at pickup with your order number.`);
  }

  // Track my order (includes "track" / "status")
  if (/\b(track( my)? order|order status|track order|where('?s| is) my order|check (?:my )?order)\b/.test(low) || /^track$/.test(low) || /^status$/.test(low)) {
    const order = getActiveOrder(req);
    if (!order) { suggestions.push('Show menu','Start a new order'); return reply('I can’t find an order to track.'); }
    const status = computeOrderStatus(order);
    const mins = Math.floor((Date.now() - (order.createdAt || Date.now())) / 60000);
    const etaMin = Math.max(0, 12 - mins);
    const etaText = status === 'ready for pickup' ? 'It is ready for pickup.' : `About ${etaMin} min remaining.`;
    const payText = order.paymentMethod === 'card' ? 'Paid by card' : 'Pay at pickup';
    suggestions.push('Start a new order');
    return reply(`Order ${order.id} — ${status}. ${etaText} Total $${Number(order.lastTotal || 0).toFixed(2)}. ${payText}.`);
  }

  // Receipt intent
  if (/\b(receipt|print receipt|show receipt|view receipt)\b/.test(low) || /^receipt$/.test(low)) {
    const order = getActiveOrder(req);
    if (!order || !order.id) { suggestions.push('Show menu','Start a new order'); return reply('I can’t find a recent order to print a receipt for.'); }
    const link = `${req.protocol}://${req.get('host')}/receipt`;
    suggestions.push('Track my order','Start a new order');
    return reply(`Here is your receipt: ${link}\nYou can open and print it.`);
  }

  // Keep shopping / New order
  if (/^(keep shopping|continue shopping)$/.test(low)) { suggestions.push('Show menu','What’s in my cart?'); return reply('Okay, keep shopping. Let me know when you’re ready to checkout.'); }
  if (/^(start a new order|new order|reset order)$/.test(low)) { req.session.cart=[]; req.session.order={}; suggestions.push('Show menu','Recommend'); return reply('Started a new order. Your cart is empty.'); }

  // Order with modifiers (remove/add)
  const NUMBER_WORDS = { one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,a:1,an:1 };
  const parseQty = (w)=> w ? (/^\d+$/.test(w) ? Math.max(1,parseInt(w,10)) : NUMBER_WORDS[w]||null) : null;
  function extractOrder(text){
    let t = text.replace(/^(?:i (?:want|would like|wanna|need)|can i (?:get|have)|may i (?:get|have)|please|pls|order|add|make|get|give me)\s+/,'').trim();
    let qty = 1; const mQty = t.match(/^(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an)\b\s*/);
    if (mQty) { const q=parseQty(mQty[1]); if(q) qty=q; t=t.slice(mQty[0].length); }
    const removed=[], extras=[];
    const pushList=(s,arr)=> String(s||'').replace(/\s*(?:,| and )\s*/g,',').split(',').map(x=>x.trim()).filter(Boolean).forEach(x=>arr.push(x));
    const reRemove=/\b(?:no|without|hold|minus)\s+([a-z][a-z\s-]+?)(?=(?:\s+(?:and|,)\s+|\s+\b(?:no|without|hold|minus|add|with|extra|plus)\b|$))/g;
    const reAdd=/\b(?:add|with|extra|plus)\s+([a-z][a-z\s-]+?)(?=(?:\s+(?:and|,)\s+|\s+\b(?:no|without|hold|minus|add|with|extra|plus)\b|$))/g;
    let m; while((m=reRemove.exec(t))!==null) pushList(m[1],removed); while((m=reAdd.exec(t))!==null) pushList(m[1],extras);
    const cleaned = t.replace(reRemove,' ').replace(reAdd,' ').replace(/\s+/g,' ').trim();
    return { qty, nameText: cleaned, removed, extras };
  }
  const parsed = extractOrder(low);
  if (parsed && parsed.nameText) {
    const item = findBestMenuMatch(parsed.nameText);
    if (item) {
      const iceNote = item.category === 'Drinks' ? extractIceNote(low) : '';
      const opts = {
        removed: (item.allowRemovals === false) ? [] : parsed.removed,
        notes: iceNote,
        extras: parsed.extras
      };
      const line = addToCart(cart, item, Math.max(1, parsed.qty || 1), opts);
      try { req.session.lastAddedLineId = line?.lineId; } catch {}
      const t = cartTotals(cart);
      const noteText = opts.notes ? ` — note: ${opts.notes}` : '';
      suggestions.push('Checkout', 'What’s in my cart?');
      return reply(`Added ${Math.max(1, parsed.qty || 1)} × ${item.name}${opts.removed.length?` (no ${opts.removed.join(', ')})`:''}${opts.extras.length?` + extras: ${opts.extras.join(', ')}`:''}${noteText}. Subtotal $${t.subtotal} · Tax (${Math.round(TAX_RATE*100)}%) $${t.tax} · Total $${t.total}.`);
    }
  }

  // Simple add fallback (no explicit modifiers)
  const m = low.match(/^(?:order|add|make|get)?\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an)?\s*(.*)$/);
  if (m && (m[1] || m[2])) {
    const qtyWord = m[1];
    const nameText = (m[2] || '').trim();
    const qty = qtyWord ? (parseQty(qtyWord) || 1) : 1;
    const item = findBestMenuMatch(nameText);
    if(item){
      const iceNote = item.category === 'Drinks' ? extractIceNote(low) : '';
      const opts = iceNote ? { notes: iceNote } : {};
      const line = addToCart(cart, item, Math.max(1, qty), opts);
      try { req.session.lastAddedLineId = line?.lineId; } catch {}
      const t = cartTotals(cart);
      const noteText = iceNote ? ` — note: ${iceNote}` : '';
      suggestions.push('Checkout', 'What’s in my cart?');
      return reply(`Added ${Math.max(1,qty)} × ${item.name}${noteText}. Subtotal $${t.subtotal} · Tax (${Math.round(TAX_RATE*100)}%) $${t.tax} · Total $${t.total}.`);
    }
  }

  return reply('Sorry, I didn’t get that. You can say "Show menu" or "Order 1 Pepperoni Pizza".');
});

// ---------- Order status API ----------
function getActiveOrder(req){ const o=req.session.order; return o && o.id ? o : null; }
function computeOrderStatus(order){
  const start = order?.createdAt || Date.now();
  const mins = Math.floor((Date.now() - start)/60000);
  if (mins < 2) return 'confirmed';
  if (mins < 8) return 'preparing';
  if (mins < 12) return 'almost ready';
  return 'ready for pickup';
}
app.get('/api/order', (req,res)=>{
  const order = getActiveOrder(req);
  if (!order) return res.status(404).json({ error: 'No active order' });
  const status = computeOrderStatus(order);
  res.json({ order: { ...order, status } });
});

// ---------- Checkout endpoints ----------
app.post('/api/checkout/pay-by-card', (req, res) => {
  const cart = ensureCart(req);
  if (cart.length === 0) return res.status(400).json({ error: 'Cart is empty' });

  const { name, cardNumber, cvc } = req.body || {};
  const nm = String(name || '').trim();
  const numDigits = String(cardNumber || '').replace(/\D/g, '');
  const cv = String(cvc || '').replace(/\D/g, '');
  if (!nm || numDigits.length < 4 || !(cv.length >= 3 && cv.length <= 4)) return res.status(400).json({ error: 'Missing card details' });

  const order = ensureOrder(req);
  order.id = genId();
  order.paymentMethod = 'card';
  order.paid = true;
  order.status = 'confirmed';

  const totals = cartTotals(cart);
  order.lastTotal = totals.total;
  order.subtotal = totals.subtotal;
  order.tax = totals.tax;
  order.taxRate = TAX_RATE;
  order.createdAt = Date.now();
  order.items = cart.map(l => ({
    name: l.name, qty: l.qty, unitPrice: l.price, basePrice: l.basePrice,
    removed: l.removed, notes: l.notes, extras: (l.extras||[]).map(e=>({name:e.name, price:+e.price}))
  }));
  order.last4 = numDigits.slice(-4).padStart(4,'0');

  cart.length = 0;
  res.json({ success:true, orderId: order.id, total: order.lastTotal, paymentMethod:'card', last4: order.last4 });
});

app.post('/api/checkout/pay-on-pickup', (req, res) => {
  const cart = ensureCart(req);
  if (!cart || cart.length === 0) return res.status(400).json({ error: 'Cart is empty' });

  const order = ensureOrder(req);
  order.id = genId();
  order.paymentMethod = 'pickup';
  order.paid = false;
  order.status = 'confirmed';

  const totals = cartTotals(cart);
  order.lastTotal = totals.total;
  order.subtotal = totals.subtotal;
  order.tax = totals.tax;
  order.taxRate = TAX_RATE;
  order.createdAt = Date.now();
  order.items = cart.map(l => ({
    name: l.name, qty: l.qty, unitPrice: l.price, basePrice: l.basePrice,
    removed: l.removed, notes: l.notes, extras: (l.extras||[]).map(e=>({name:e.name, price:+e.price}))
  }));

  cart.length = 0;
  res.json({ success:true, orderId: order.id, total: totals.total, paymentMethod:'pickup' });
});

// ---------- Receipt page ----------
app.get('/receipt', (req, res) => {
  const order = getActiveOrder(req);
  if (!order || !order.id) {
    res.status(404).send(`<!doctype html><html><head><meta charset="utf-8"><title>No Receipt</title>
      <style>body{font-family:Arial,sans-serif;margin:40px;color:#111} .card{max-width:720px;margin:0 auto}</style></head>
      <body><div class="card"><h2>No recent order</h2><p>Place an order to print a receipt.</p></div></body></html>`);
    return;
  }
  const pct = Math.round((order.taxRate ?? TAX_RATE) * 100);
  const created = new Date(order.createdAt || Date.now());
  const fmt = (n)=> `$${Number(n||0).toFixed(2)}`;
  const itemsHtml = (order.items || []).map(it => {
    const mods = (it.removed && it.removed.length) ? `<div class="muted">No ${it.removed.join(', ')}</div>` : '';
    const xtra = (it.extras && it.extras.length) ? `<div class="muted">Extras: ${it.extras.map(e => `${e.name} (${fmt(e.price)})`).join(', ')}</div>` : '';
    const note = it.notes ? `<div class="muted">Note: ${it.notes}</div>` : '';
    const lineTotal = (it.unitPrice || it.price) * it.qty;
    return `<tr><td><div class="item-name">${it.qty} × ${it.name}</div>${mods}${xtra}${note}</td><td class="num">${fmt(lineTotal)}</td></tr>`;
  }).join('');
  const payLine = order.paymentMethod === 'card' ? `Paid by card •••• ${order.last4 || 'XXXX'}` : 'Pay at pickup';
  res.send(`<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${order.id}</title>
  <style>:root{--ink:#111827;--muted:#6b7280;--line:#e5e7eb;--accent:#1d4ed8}*{box-sizing:border-box}
  body{font-family:Arial,Helvetica,sans-serif;color:var(--ink);margin:0;background:#fff}.wrap{max-width:720px;margin:28px auto;padding:0 16px}
  .header{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}.brand{font-size:22px;font-weight:700}
  .meta{color:var(--muted);font-size:13px}.receipt{border:1px solid var(--line);border-radius:10px;padding:16px}
  table{width:100%;border-collapse:collapse}tr+tr td{border-top:1px dashed var(--line)}td{padding:10px 0;vertical-align:top}
  .item-name{font-weight:600}.muted{color:var(--muted);font-size:12px;margin-top:2px}.num{text-align:right;white-space:nowrap}
  .totals{margin-top:12px;padding-top:8px;border-top:2px solid var(--line)}.totals-row{display:flex;justify-content:space-between;margin:6px 0}
  .totals-row.total{font-weight:700;font-size:18px}.footer{margin-top:14px;display:flex;justify-content:space-between;align-items:center}
  .btn-print{background:var(--accent);color:#fff;border:none;padding:8px 12px;border-radius:8px;cursor:pointer}@media print{.btn-print{display:none}}
  </style></head><body><div class="wrap"><div class="header"><div><div class="brand">Restaurant Receipt</div>
  <div class="meta">Order ${order.id} · ${created.toLocaleString()}</div></div><button class="btn-print" onclick="window.print()">Print</button></div>
  <div class="receipt"><table>${itemsHtml}</table><div class="totals">
  <div class="totals-row"><div>Subtotal</div><div class="num">${fmt(order.subtotal)}</div></div>
  <div class="totals-row"><div>Tax (${pct}%)</div><div class="num">${fmt(order.tax)}</div></div>
  <div class="totals-row total"><div>Total</div><div class="num">${fmt(order.lastTotal ?? order.total)}</div></div>
  </div><div class="footer"><div class="meta">${payLine}</div><div class="meta">Thank you for your order!</div></div></div></div></body></html>`);
});

// ---------- Root + listen ----------
app.get('/', (req,res)=> res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, ()=> console.log(`Server running at http://localhost:${PORT}`));