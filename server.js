const express = require('express');
const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let customers = [
  { id: 1, name: 'Ramesh Kumar', phone: '9876543210', udhaar: 320 },
  { id: 2, name: 'Suresh Yadav', phone: '9876543211', udhaar: 150 },
  { id: 3, name: 'Lakshmi Devi', phone: '9876543212', udhaar: 0 },
  { id: 4, name: 'Abdul Rahman', phone: '9876543213', udhaar: 540 },
  { id: 5, name: 'Priya Sharma', phone: '9876543214', udhaar: 85 }
];

let inventory = [
  { sku: 'sugar', aliases: ['sugar', 'cheeni', 'chini', 'bellam'], name: 'Sugar (Cheeni)', unit: 'kg', price: 45, stock: 25 },
  { sku: 'oil', aliases: ['oil', 'tel', 'sunflower oil', 'nune'], name: 'Sunflower Oil (Tel)', unit: 'litre', price: 140, stock: 12 },
  { sku: 'atta', aliases: ['atta', 'flour', 'wheat flour', 'pindi'], name: 'Wheat Flour (Atta)', unit: 'kg', price: 42, stock: 4 },
  { sku: 'rice', aliases: ['rice', 'chawal', 'biyyam'], name: 'Sona Masoori Rice', unit: 'kg', price: 58, stock: 30 },
  { sku: 'dal', aliases: ['dal', 'toor dal', 'pappu'], name: 'Toor Dal', unit: 'kg', price: 135, stock: 3 },
  { sku: 'milk', aliases: ['milk', 'doodh', 'paalu'], name: 'Toned Milk', unit: 'litre', price: 54, stock: 8 }
];

let logs = [
  { time: '08:15 PM', text: 'Ramesh took 2 kg sugar on udhaar', summary: 'Ramesh Kumar: +Rs. 90 Udhaar', undoable: false }
];

app.get('/api/state', (req, res) => {
  res.json({ customers, inventory, logs, hasOptionalAiKey: Boolean(process.env.OPENAI_API_KEY) });
});

app.post('/api/voice-command', (req, res) => {
  const raw = (req.body.transcript || '').trim();
  if (!raw) return res.status(400).json({ error: 'Empty speech input' });

  const lower = raw.toLowerCase();

  if (lower.includes('low') || lower.includes('stock') || lower.includes('kam')) {
    const lowItems = inventory.filter(i => i.stock <= 5).map(i => i.name + ' (' + i.stock + ' ' + i.unit + ' left)');
    const reply = lowItems.length ? 'Low stock alert: ' + lowItems.join(', ') + '.' : 'All store items are well stocked.';
    logs.unshift({ time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), text: raw, summary: reply, undoable: false });
    return res.json({ status: 'ok', reply, customers, inventory, logs });
  }

  let matchedCustomer = customers.find(c => lower.includes(c.name.split(' ').at(0).toLowerCase()));
  if (!matchedCustomer) {
    return res.json({
      status: 'clarify',
      reply: 'Customer name not recognized. Say a name like Ramesh, Suresh, Lakshmi, Abdul, or Priya.',
      customers, inventory, logs
    });
  }

  if (lower.includes('owe') || lower.includes('balance') || lower.includes('kitna') || lower.includes('entha')) {
    const reply = matchedCustomer.name + ' currently owes ' + matchedCustomer.udhaar + ' rupees.';
    logs.unshift({ time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), text: raw, summary: reply, undoable: false });
    return res.json({ status: 'ok', reply, customers, inventory, logs });
  }

  let totalBill = 0;
  let itemsParsed = [];

  inventory.forEach(item => {
    const aliasFound = item.aliases.find(a => lower.includes(a));
    if (aliasFound) {
      const regex = new RegExp('(\\d+)\\s*(?:kg|kilo|litre|liter|l)?\\s*' + aliasFound, 'i');
      const match = lower.match(regex);
      const qty = match ? parseInt(match.at(1), 10) : 1;
      const cost = qty * item.price;
      totalBill += cost;
      item.stock = Math.max(0, item.stock - qty);
      itemsParsed.push({ sku: item.sku, qty, label: qty + ' ' + item.unit + ' ' + item.name + ' (Rs.' + cost + ')' });
    }
  });

  let cashPaid = 0;
  const paidMatch = lower.match(/(?:paid|jama|cash|gave)\s*(\d+)|(\d+)\s*(?:rupees|rs|rupaye)?\s*(?:paid|jama|cash)/i);
  if (paidMatch) {
    cashPaid = parseInt(paidMatch.at(1) || paidMatch.at(2), 10);
  }

  if (totalBill === 0 && cashPaid === 0) {
    return res.json({
      status: 'clarify',
      reply: 'Heard ' + matchedCustomer.name + ', but missed the item or quantity. Try saying: "' + matchedCustomer.name.split(' ').at(0) + ' took 2 kg sugar and paid 50 rupees."',
      customers, inventory, logs
    });
  }

  const netUdhaar = totalBill - cashPaid;
  matchedCustomer.udhaar = Math.max(0, matchedCustomer.udhaar + netUdhaar);

  const summary = matchedCustomer.name + ': ' + (itemsParsed.map(i => i.label).join(', ') || 'Payment') + ' | Cash Rs.' + cashPaid + ' | Net Udhaar ' + (netUdhaar >= 0 ? '+' : '') + 'Rs.' + netUdhaar;
  const reply = netUdhaar >= 0
    ? 'Updated ' + matchedCustomer.name + '. Added ' + netUdhaar + ' rupees to udhaar. Total due is ' + matchedCustomer.udhaar + ' rupees.'
    : 'Recorded payment of ' + cashPaid + ' rupees from ' + matchedCustomer.name + '. Remaining due is ' + matchedCustomer.udhaar + ' rupees.';

  logs.unshift({
    id: Date.now(),
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    text: raw,
    summary,
    undoable: true,
    undoData: { customerId: matchedCustomer.id, netUdhaar, itemsParsed }
  });

  res.json({ status: 'ok', reply, customers, inventory, logs });
});

app.post('/api/undo', (req, res) => {
  const lastUndoable = logs.find(l => l.undoable);
  if (!lastUndoable) return res.json({ status: 'none', customers, inventory, logs });

  const { customerId, netUdhaar, itemsParsed } = lastUndoable.undoData;
  const cust = customers.find(c => c.id === customerId);
  if (cust) cust.udhaar = Math.max(0, cust.udhaar - netUdhaar);
  itemsParsed.forEach(p => {
    const inv = inventory.find(i => i.sku === p.sku);
    if (inv) inv.stock += p.qty;
  });
  lastUndoable.undoable = false;
  lastUndoable.summary = '[UNDONE] ' + lastUndoable.summary;
  res.json({ status: 'undone', reply: 'Last transaction undone.', customers, inventory, logs });
});

app.listen(PORT, '0.0.0.0', () => console.log('BolKhata running at http://localhost:' + PORT));
