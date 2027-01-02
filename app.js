const $ = selector => document.querySelector(selector);
const moduleNames = ['orders', 'products', 'customers', 'suppliers', 'campaigns', 'clients', 'projects', 'tasks', 'employees', 'invoices', 'feedback'];
const labels = {
  overview: 'Executive Overview', ecommerce: 'E-commerce Workspace', agency: 'Digital Agency Workspace',
  orders: 'Order Management', products: 'Products & Inventory', customers: 'Customer Management',
  suppliers: 'Supplier Management', campaigns: 'Marketing Management', clients: 'Client CRM',
  projects: 'Project Management', tasks: 'Task Management', employees: 'Employee Management',
  invoices: 'Quotations & Invoices', feedback: 'Feedback & Reviews', finance: 'Financial Management',
  reports: 'Reports & Analytics', team: 'Team & Access'
};
const configs = {
  orders: {title: 'Orders', fields: [['id','Order ID'],['customer','Customer'],['product','Product'],['qty','Quantity','number'],['total','Order value (£)','number'],['payment','Payment status','select','Paid,Pending,Refunded'],['shipping','Shipping status','select','Processing,Dispatched,Delivered,Cancelled'],['date','Order date','date']]},
  products: {title: 'Products & Inventory', fields: [['id','SKU'],['name','Product name'],['category','Category','select','Electronics,Wearables,Audio,Accessories,Computing,Fashion'],['cost','Purchase price (£)','number'],['selling','Selling price (£)','number'],['stock','Available stock','number'],['status','Status','select','Active,Low stock,Out of stock,Discontinued']]},
  customers: {title: 'Customers', fields: [['id','Customer ID'],['name','Full name'],['email','Email','email'],['phone','Phone'],['location','Location'],['orders','Number of orders','number'],['spent','Total spending (£)','number'],['status','Status','select','Active,At risk,Inactive']]},
  suppliers: {title: 'Suppliers', fields: [['id','Supplier ID'],['name','Supplier name'],['contact','Email','email'],['phone','Phone'],['products','Products supplied','number'],['performance','Performance score','number'],['status','Status','select','Active,On hold']]},
  campaigns: {title: 'Marketing campaigns', fields: [['id','Campaign ID'],['name','Campaign name'],['channel','Channel','select','Facebook Ads,Google Ads,TikTok Ads,Email'],['spend','Spend (£)','number'],['clicks','Clicks','number'],['conversions','Conversions','number'],['roas','ROAS'],['status','Status','select','Active,Paused,Completed']]},
  clients: {title: 'Client CRM', fields: [['id','Client ID'],['name','Company name'],['contact','Contact person'],['email','Email','email'],['phone','Phone'],['service','Service interested in'],['value','Potential value (£)','number'],['status','Lead stage','select','New Lead,Contacted,Qualified,Meeting Scheduled,Proposal Sent,Negotiation,Won,Lost'],['source','Lead source'],['followup','Follow-up date','date']]},
  projects: {title: 'Projects', fields: [['id','Project ID'],['client','Client'],['title','Project title'],['category','Category'],['employee','Assigned employee'],['start','Start date','date'],['deadline','Deadline','date'],['budget','Budget (£)','number'],['paid','Amount paid (£)','number'],['progress','Progress (%)','number'],['status','Status','select','Not Started,In Progress,Under Review,Waiting for Client,Completed,Cancelled']]},
  tasks: {title: 'Tasks', fields: [['id','Task ID'],['title','Task title'],['employee','Assigned employee'],['project','Related project'],['priority','Priority','select','High,Medium,Low'],['deadline','Deadline','date'],['status','Status','select','To Do,In Progress,Review,Completed']]},
  employees: {title: 'Employees', fields: [['id','Employee ID'],['name','Employee name'],['position','Position'],['salary','Monthly salary (£)','number'],['projects','Assigned projects','number'],['tasks','Tasks','number'],['performance','Performance (%)','number'],['status','Status','select','Active,On leave,Inactive']]},
  invoices: {title: 'Quotes & invoices', fields: [['id','Document ID'],['client','Client'],['type','Type','select','Quotation,Invoice'],['amount','Total (£)','number'],['paid','Amount paid (£)','number'],['status','Payment status','select','Unpaid,Part-paid,Paid,Overdue'],['due','Due date','date']]},
  feedback: {title: 'Feedback & reviews', fields: [['id','Review ID'],['name','Customer / client'],['item','Product or project'],['rating','Rating (1–5)','number'],['comment','Written feedback','textarea'],['date','Date received','date'],['category','Category','select','Product,Service,Delivery,Support'],['status','Complaint status','select','Open,In progress,Resolved'],['assigned','Assigned staff']]}
};
const roleOptions = ['Admin','Manager','HR','Staff','Employee','Viewer'];
const pageOptions = Object.keys(labels);
const emptyDb = () => Object.fromEntries(moduleNames.map(key => [key, []]));
let db = emptyDb();
let user = null;
let pages = [];
let teamUsers = [];
let auditLogs = [];
let current = 'overview';
let activeConfig = '';
let editingId = '';
let toastTimer;

function h(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}
function exportTeamCSV() {
  const quote=value=>`"${String(value??'').replaceAll('"','""')}"`;
  const fields=['name','email','role','status','department','jobTitle','phone','permissions'];
  const rows=teamUsers.map(member=>fields.map(field=>quote(field==='permissions'?(member.role==='Admin'?['All pages']:(member.permissions||[])).join('; '):member[field])).join(','));
  download([fields.map(quote).join(','),...rows].join('\r\n'),'team-access.csv','text/csv;charset=utf-8');
  notify('Team CSV export prepared.');
}
function money(value) {
  return '£' + Number(value || 0).toLocaleString('en-GB', {maximumFractionDigits: 0});
}
function today() {
  return new Date().toISOString().slice(0, 10);
}
function notify(message, error = false) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.style.background = error ? '#9d2637' : '';
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}
async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: {'Content-Type': 'application/json', ...(options.headers || {})}
  });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    if (response.status === 401 && user) {
      user = null;
      db = emptyDb();
      pages = [];
      showLogin();
      showLoginMessage(data.error || 'Your session expired. Please sign in again.');
    }
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  return data;
}
function showLogin() {
  document.documentElement.classList.add('login-active');
  document.body.classList.add('login-active');
  $('#loginback').classList.add('show');
  $('#loginEmail').focus();
}
function hideLogin() {
  document.documentElement.classList.remove('login-active');
  document.body.classList.remove('login-active');
  $('#loginback').classList.remove('show');
}
function showLoginMessage(message) {
  const box = $('#loginMessage');
  box.textContent = message;
  box.hidden = !message;
}
function initials(name) {
  return String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();
}
function applyAccess() {
  document.querySelectorAll('#nav button[data-page]').forEach(button => {
    button.style.display = pages.includes(button.dataset.page) ? 'flex' : 'none';
  });
  $('#profileButton').textContent = initials(user?.name);
  const teamLink = pages.includes('team') ? `<button onclick="go('team')">Team & access</button>` : '';
  $('#profileMenu').innerHTML = `<div class="profile-head"><strong>${h(user?.name)}</strong><small class="muted">${h(user?.role)} · ${h(user?.email)}</small></div>${teamLink}<button onclick="signOut()">Sign out</button>`;
}
function setWorkspace(payload) {
  user = payload.user;
  pages = payload.pages || [];
  db = {...emptyDb(), ...(payload.db || {})};
  teamUsers = payload.team || [];
  auditLogs = payload.auditLogs || [];
  applyAccess();
}
async function loadWorkspace() {
  setWorkspace(await api('/api/state'));
  hideLogin();
  render();
}
function pageAllowed(page = current) {
  return pages.includes(page);
}
function canWrite(page = current) {
  return Boolean(user && user.role !== 'Viewer' && pageAllowed(page));
}
function metric(label, value, icon, detail) {
  return `<div class="card"><div class="metric-top">${h(label)}<span class="metric-icon">${h(icon)}</span></div><div class="metric-value">${h(value)}</div><div class="trend">${h(detail)}</div></div>`;
}
function chart() {
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const revenue = Array(12).fill(0);
  const profit = Array(12).fill(0);
  db.orders.forEach(row => {
    const month = new Date(row.date || today()).getMonth();
    if (!Number.isNaN(month)) revenue[month] += Number(row.total || 0);
  });
  db.invoices.forEach(row => {
    const month = new Date(row.due || today()).getMonth();
    if (!Number.isNaN(month)) revenue[month] += Number(row.paid || 0);
  });
  db.campaigns.forEach(row => {
    const month = new Date(row.date || today()).getMonth();
    if (!Number.isNaN(month)) profit[month] += Number(row.spend || 0);
  });
  db.employees.forEach(row => {
    const month = new Date(row.date || today()).getMonth();
    if (!Number.isNaN(month)) profit[month] += Number(row.salary || 0);
  });
  const max = Math.max(1, ...revenue, ...profit);
  return `<div class="chart">${months.map((month, i) => `<div class="barcol"><div class="bar" style="height:${Math.max(3, revenue[i] / max * 100)}%"></div><div class="bar alt" style="height:${Math.max(3, profit[i] / max * 100)}%"></div><span class="barlabel">${month}</span></div>`).join('')}</div><div class="legend"><span><i class="dot"></i>Revenue</span><span><i class="dot alt"></i>Expenses</span></div>`;
}
function overview() {
  const revenue = db.orders.reduce((sum, row) => sum + Number(row.total || 0), 0) + db.invoices.reduce((sum, row) => sum + Number(row.paid || 0), 0);
  const expenses = db.campaigns.reduce((sum, row) => sum + Number(row.spend || 0), 0) + db.employees.reduce((sum, row) => sum + Number(row.salary || 0), 0);
  const outstanding = db.invoices.reduce((sum, row) => sum + Math.max(0, Number(row.amount || 0) - Number(row.paid || 0)), 0);
  const displayName = h(user.name.split(/\s+/)[0] || user.name);
  const transactions = [...db.orders.map(row => ({id:row.id, name:row.customer, detail:row.product, amount:row.total, status:row.payment, page:'orders'})), ...db.invoices.map(row => ({id:row.id, name:row.client, detail:row.type, amount:row.paid, status:row.status, page:'invoices'}))].slice(-5).reverse();
  const projects = db.projects.slice(0, 5);
  return `<div class="welcome"><div><h1>Welcome back, ${displayName}</h1><div class="sub">Your business overview across commerce and agency operations.</div></div><div class="actions"><button class="btn" onclick="exportAll()">⇩ Export data</button></div></div>
    <div class="grid metrics">${metric('Total revenue',money(revenue),'↗','Recorded sales and payments')}${metric('Net profit',money(revenue-expenses),'£','After recorded expenses')}${metric('E-commerce orders',db.orders.length,'▣','All recorded orders')}${metric('Total expenses',money(expenses),'↘','Marketing and salaries')}${metric('Total customers',db.customers.length,'♙','Current records')}${metric('Agency clients',db.clients.length,'♧','Client pipeline')}${metric('Active projects',db.projects.filter(row => !['Completed','Cancelled'].includes(row.status)).length,'▤','In delivery')}${metric('Outstanding invoices',money(outstanding),'▧','Awaiting payment')}</div>
    <div class="grid two"><div class="card"><div class="cardhead"><h3>Revenue & expense overview</h3><span class="muted">${new Date().getFullYear()} · Year to date</span></div>${chart()}</div><div class="card"><div class="cardhead"><h3>Business performance</h3><span class="pill">Combined view</span></div><div class="list"><div class="listrow"><div class="prod"><div class="thumb">▣</div><div><strong>E-commerce</strong><small>Product sales & orders</small></div></div><b>${money(db.orders.reduce((sum,row) => sum + Number(row.total || 0),0))}</b></div><div class="progress"><span style="width:72%"></span></div><div class="listrow"><div class="prod"><div class="thumb">◈</div><div><strong>Digital agency</strong><small>Client invoice payments</small></div></div><b>${money(db.invoices.reduce((sum,row) => sum + Number(row.paid || 0),0))}</b></div><div class="progress"><span style="width:54%;background:var(--cyan)"></span></div><div class="notice">Summary is calculated from the shared records available to your account.</div></div></div>
    <div class="grid two"><div class="card"><div class="cardhead"><h3>Recent transactions</h3><button class="btn" onclick="go('orders')">View orders</button></div><div class="list">${transactions.length ? transactions.map(row => `<div class="listrow"><div class="prod"><div class="thumb">£</div><div><strong>${h(row.id)} · ${h(row.name)}</strong><small>${h(row.detail)}</small></div></div><div style="text-align:right"><b>${money(row.amount)}</b><br><span class="pill">${h(row.status)}</span></div></div>`).join('') : '<div class="empty">Transactions will appear here as records are added.</div>'}</div></div><div class="card"><div class="cardhead"><h3>Agency project health</h3><button class="btn" onclick="go('projects')">All projects</button></div><div class="list">${projects.length ? projects.map(row => `<div><div class="listrow"><strong>${h(row.title)}</strong><small>${h(row.progress || 0)}%</small></div><div class="progress" style="width:100%;margin-top:7px"><span style="width:${Math.max(0,Math.min(100,Number(row.progress)||0))}%"></span></div></div>`).join('') : '<div class="empty">Create a project to see delivery health.</div>'}</div></div></div>`;
}
function workspace(type) {
  const commerce = type === 'ecommerce';
  const stats = commerce
    ? [['Gross sales',money(db.orders.reduce((sum,row)=>sum+Number(row.total||0),0))],['Orders',db.orders.length],['Customers',db.customers.length],['Products',db.products.length]]
    : [['Client pipeline',money(db.clients.reduce((sum,row)=>sum+Number(row.value||0),0))],['Active clients',db.clients.length],['Projects',db.projects.length],['Employees',db.employees.length]];
  const alerts = commerce
    ? db.products.filter(row => Number(row.stock) < 10).slice(0, 6).map(row => [row.name, `${row.stock || 0} units left`, 'Stock alert'])
    : db.projects.filter(row => Number(row.progress) < 100).slice(0, 6).map(row => [row.title, `Due ${row.deadline || 'not set'}`, row.status || 'In progress']);
  const mainPage = commerce ? 'orders' : 'projects';
  return `<div class="welcome"><div><h1>${commerce?'E-commerce':'Digital Agency'} workspace</h1><div class="sub">Manage ${commerce?'store operations, stock, customers and marketing':'clients, projects, delivery and team'}.</div></div><div class="actions"><button class="btn primary" onclick="go('${mainPage}')">Manage ${commerce?'orders':'projects'} →</button></div></div>
    <div class="grid metrics">${stats.map((row,index)=>metric(row[0],row[1],['◈','▣','♙','▤'][index],'Shared records')).join('')}</div>
    <div class="grid two"><div class="card"><div class="cardhead"><h3>${commerce?'Sales performance':'Project delivery'}</h3><span class="muted">Monthly view</span></div>${chart()}</div><div class="card"><div class="cardhead"><h3>${commerce?'Inventory alerts':'Project health'}</h3></div><div class="list">${alerts.length ? alerts.map(row=>`<div class="listrow"><div class="prod"><div class="thumb">${commerce?'▣':'◈'}</div><div><strong>${h(row[0])}</strong><small>${h(row[1])}</small></div></div><span class="pill warn">${h(row[2])}</span></div>`).join('') : '<div class="empty">No alerts right now.</div>'}</div></div></div>`;
}
function displayValue(key, value) {
  if (['amount','paid','budget','total','selling','cost','spent','salary','value'].includes(key)) return h(money(value));
  if (key === 'rating') return `${'★'.repeat(Math.max(0,Math.min(5,Number(value)||0)))} (${h(value)}/5)`;
  if (key === 'progress') return `<div style="display:flex;align-items:center;gap:8px"><div class="progress"><span style="width:${Math.max(0,Math.min(100,Number(value)||0))}%"></span></div>${h(value)}%</div>`;
  if (key === 'status') return `<span class="pill ${['Pending','Unpaid','Open','Lost','Out of stock','Paused','Overdue'].includes(value)?'warn':''}">${h(value)}</span>`;
  return h(value);
}
function tablePage(key) {
  const config = configs[key];
  const records = db[key] || [];
  const query = ($('#globalSearch').value || '').trim().toLowerCase();
  const filter = $('#statusFilter')?.value || '';
  const rows = records.filter(record =>
    Object.values(record).join(' ').toLowerCase().includes(query) &&
    (!filter || record.status === filter)
  );
  const writable = canWrite(key);
  return `<div class="welcome"><div><h1>${h(config.title)}</h1><div class="sub">${rows.length} records · Shared workspace data</div></div><div class="actions"><button class="btn" onclick="exportCSV('${key}')">⇩ Export CSV</button>${writable?`<button class="btn primary" onclick="openForm('${key}')">＋ Add record</button>`:''}</div></div>
    <div class="toolbar"><input class="field" id="tableSearch" placeholder="Search ${h(config.title.toLowerCase())}..." value="${h(query)}"><select class="field" id="statusFilter"><option value="">All statuses</option>${[...new Set(records.map(row=>row.status).filter(Boolean))].map(status=>`<option value="${h(status)}" ${status===filter?'selected':''}>${h(status)}</option>`).join('')}</select><span class="muted">${rows.length} results</span></div>
    <div class="tablewrap"><table class="data"><thead><tr>${config.fields.map(field=>`<th>${h(field[1])}</th>`).join('')}${writable?'<th>Actions</th>':''}</tr></thead><tbody>${rows.map(record=>{const safeId=encodeURIComponent(String(record.id));return `<tr>${config.fields.map(field=>`<td>${displayValue(field[0],record[field[0]])}</td>`).join('')}${writable?`<td class="rowactions"><button onclick="editRecord('${key}','${safeId}')">Edit</button><button class="danger" onclick="deleteRecord('${key}','${safeId}')">Delete</button></td>`:''}</tr>`}).join('')}</tbody></table>${rows.length?'':'<div class="empty">No matching records yet.</div>'}</div>`;
}
function finance() {
  const sales = db.orders.reduce((sum,row)=>sum+Number(row.total||0),0);
  const payments = db.invoices.reduce((sum,row)=>sum+Number(row.paid||0),0);
  const income = sales + payments;
  const salaries = db.employees.reduce((sum,row)=>sum+Number(row.salary||0),0);
  const ads = db.campaigns.reduce((sum,row)=>sum+Number(row.spend||0),0);
  const expenses = salaries + ads;
  return `<div class="welcome"><div><h1>Financial management</h1><div class="sub">Revenue, costs and invoice collection from workspace records.</div></div></div><div class="grid metrics">${metric('Total income',money(income),'↗','Sales and client payments')}${metric('Operating expenses',money(expenses),'↘','Campaigns and salaries')}${metric('Gross profit',money(income-ads),'£','Before salaries')}${metric('Net profit',money(income-expenses),'◈','Current estimate')}</div><div class="grid two"><div class="card"><div class="cardhead"><h3>Expense breakdown</h3></div>${[['Employee salaries',salaries],['Marketing spend',ads]].map(row=>`<div style="margin:18px 0"><div class="listrow"><b>${row[0]}</b><b>${money(row[1])}</b></div><div class="progress" style="width:100%;margin-top:7px"><span style="width:${expenses?Math.round(row[1]/expenses*100):0}%"></span></div></div>`).join('')}</div><div class="card"><div class="cardhead"><h3>Payment collection</h3></div><div class="list">${db.invoices.length?db.invoices.map(row=>`<div class="listrow"><div><b>${h(row.id)}</b><div class="muted">${h(row.client)}</div></div><div style="text-align:right"><b>${money(Number(row.amount||0)-Number(row.paid||0))}</b><div class="muted">Outstanding</div></div></div>`).join(''):'<div class="empty">Add invoices to track collection.</div>'}</div></div></div>`;
}
function feedback() {
  const average = db.feedback.length ? (db.feedback.reduce((sum,row)=>sum+Number(row.rating||0),0)/db.feedback.length).toFixed(1) : '0.0';
  const positive = db.feedback.filter(row=>Number(row.rating)>=4).length;
  const open = db.feedback.filter(row=>row.status!=='Resolved').length;
  return `<div class="welcome"><div><h1>Feedback & customer satisfaction</h1><div class="sub">Monitor reviews and complaints across both businesses.</div></div></div><div class="grid metrics">${metric('Average rating',`${average}/5`,'★','Across all reviews')}${metric('Total reviews',db.feedback.length,'✎','All time')}${metric('Positive reviews',positive,'☺',`${db.feedback.length?Math.round(positive/db.feedback.length*100):0}% of reviews`)}${metric('Unresolved feedback',open,'⚑','Requires attention')}</div>${tablePage('feedback')}`;
}
function reports() {
  const cards = [['Sales performance','orders','Revenue, order count and payment status'],['Product performance','products','Pricing, stock and product catalogue'],['Customer acquisition','customers','Customer base and lifetime spend'],['Inventory performance','products','Stock levels and low-stock alerts'],['Project profitability','projects','Project budget, amount paid and progress'],['Client acquisition','clients','Lead pipeline and estimated value'],['Employee performance','employees','Team workload and performance'],['Marketing performance','campaigns','Spend, clicks, conversions and ROAS'],['Customer satisfaction','feedback','Ratings, reviews and complaint status']];
  return `<div class="welcome"><div><h1>Reports & analytics</h1><div class="sub">Export operational records for business reviews.</div></div><button class="btn primary" onclick="exportAll()">⇩ Export all CSV</button></div><div class="grid three">${cards.map(row=>`<div class="card"><div class="cardhead"><h3>${h(row[0])}</h3><span class="metric-icon">▤</span></div><p class="sub">${h(row[2])}</p><button class="btn" onclick="exportCSV('${row[1]}')">Download CSV →</button></div>`).join('')}</div>`;
}
function teamPage() {
  const admin = user.role === 'Admin';
  const active = teamUsers.filter(member=>member.status==='Active').length;
  const query = ($('#teamSearch')?.value || $('#globalSearch').value || '').trim().toLowerCase();
  const roleFilter = $('#teamRoleFilter')?.value || '';
  const statusFilter = $('#teamStatusFilter')?.value || '';
  const filteredUsers = teamUsers.filter(member =>
    (!roleFilter || member.role === roleFilter) &&
    (!statusFilter || member.status === statusFilter) &&
    Object.values(member).join(' ').toLowerCase().includes(query)
  );
  return `<div class="welcome"><div><h1>Team & access</h1><div class="sub">${teamUsers.length} workspace accounts · ${active} active</div></div>${admin?'<button class="btn primary" onclick="openTeamForm()">＋ Add team member</button>':''}</div>
    ${admin?'<div class="notice">Manage individual accounts, roles, page permissions and password resets. Passwords are never displayed or exported.</div>':''}
    <div class="grid metrics">${metric('Team members',teamUsers.length,'♙','Total accounts')}${metric('Active users',active,'✓','Can sign in')}${metric('Managers / HR',teamUsers.filter(member=>['Manager','HR','Admin'].includes(member.role)).length,'♙','Management roles')}${metric('Restricted viewers',teamUsers.filter(member=>member.role==='Viewer').length,'◉','Read-only access')}</div>
    <div class="toolbar"><input class="field" id="teamSearch" placeholder="Search team members..." value="${h(query)}"><select class="field" id="teamRoleFilter"><option value="">All roles</option>${roleOptions.map(role=>`<option value="${h(role)}" ${role===roleFilter?'selected':''}>${h(role)}</option>`).join('')}</select><select class="field" id="teamStatusFilter"><option value="">All statuses</option>${['Active','Inactive'].map(status=>`<option value="${status}" ${status===statusFilter?'selected':''}>${status}</option>`).join('')}</select><button class="btn" onclick="exportTeamCSV()">⇩ Export CSV</button></div>
    <div class="tablewrap"><table class="data"><thead><tr><th>Person</th><th>Contact</th><th>Role</th><th>Department</th><th>Permissions</th><th>Status</th>${admin?'<th>Actions</th>':''}</tr></thead><tbody>${filteredUsers.map(member=>`<tr><td><b>${h(member.name)}</b><br><small class="muted">${h(member.jobTitle||'Workspace member')}</small></td><td>${h(member.email)}<br><small class="muted">${h(member.phone||'')}</small></td><td><span class="pill role-${h(member.role.toLowerCase())}">${h(member.role)}</span></td><td>${h(member.department||'—')}</td><td><div class="permissions">${(member.role==='Admin'?['All pages']:(member.permissions?.length?member.permissions:[])).slice(0,5).map(page=>`<span class="permission-chip">${h(labels[page]||page)}</span>`).join('')||'<span class="muted">Role defaults</span>'}</div></td><td><span class="pill ${member.status==='Active'?'':'bad'}">${h(member.status)}</span></td>${admin?`<td class="rowactions"><button onclick="editTeamUser('${h(member.id)}')">Edit</button>${member.id!==user.id?`<button class="danger" onclick="deleteTeamUser('${h(member.id)}')">Delete</button>`:''}</td>`:''}</tr>`).join('')}</tbody></table>${filteredUsers.length?'':'<div class="empty">No matching team members found.</div>'}</div>
    ${pages.includes('team')?`<div class="card" style="margin-top:16px"><div class="cardhead"><h3>Recent account activity</h3><button class="btn" onclick="exportAudit()">⇩ Export activity</button></div><div class="list">${auditLogs.length?auditLogs.slice(0,10).map(row=>`<div class="listrow"><div><b>${h(row.action)}</b><div class="muted">${h(row.user)} · ${h(row.by)}</div></div><small class="muted">${h(row.time)}</small></div>`).join(''):'<div class="empty">No team activity yet.</div>'}</div></div>`:''}`;
}
function render() {
  if (!user) return;
  if (!pageAllowed(current)) current = pages[0] || 'overview';
  document.querySelectorAll('#nav button[data-page]').forEach(button=>button.classList.toggle('active',button.dataset.page===current));
  $('#crumb').textContent = labels[current] || current;
  let content = '';
  if (current === 'overview') content = overview();
  else if (current === 'ecommerce' || current === 'agency') content = workspace(current);
  else if (current === 'team') content = teamPage();
  else if (current === 'finance') content = finance();
  else if (current === 'reports') content = reports();
  else if (current === 'feedback') content = feedback();
  else if (configs[current]) content = tablePage(current);
  $('#content').innerHTML = content;
  const tableSearch = $('#tableSearch');
  if (tableSearch) tableSearch.addEventListener('input', event => { $('#globalSearch').value=event.target.value; render(); const field=$('#tableSearch'); field?.focus(); field?.setSelectionRange(field.value.length,field.value.length); });
  const teamSearch=$('#teamSearch');
  if(teamSearch) teamSearch.addEventListener('input',event=>{const cursor=event.target.selectionStart;$('#globalSearch').value=event.target.value;render();$('#teamSearch')?.focus();$('#teamSearch')?.setSelectionRange(cursor,cursor);});
  $('#teamRoleFilter')?.addEventListener('change',render);
  $('#teamStatusFilter')?.addEventListener('change',render);
  $('#statusFilter')?.addEventListener('change', render);
}
function go(page) {
  if (!pageAllowed(page)) return notify('You do not have access to that page.', true);
  current = page;
  render();
  window.scrollTo(0,0);
}
function nextId(key) {
  const existing = new Set((db[key]||[]).map(row=>row.id));
  let id;
  do { id = `${key.slice(0,3).toUpperCase()}-${Math.floor(1000+Math.random()*8999)}`; } while (existing.has(id));
  return id;
}
function inputFor(field, value, disabled = false) {
  const [name,label,type='text',options=''] = field;
  const required = name === 'id' || name === 'name' || name === 'email' || name === 'title' ? 'required' : '';
  const lock = disabled ? 'readonly' : '';
  const safeValue = h(value);
  let control;
  if (type === 'select') control = `<select name="${h(name)}" ${required} ${disabled?'disabled':''}>${options.split(',').map(option=>`<option value="${h(option)}" ${option===value?'selected':''}>${h(option)}</option>`).join('')}</select>`;
  else if (type === 'textarea') control = `<textarea name="${h(name)}" ${lock}>${safeValue}</textarea>`;
  else control = `<input name="${h(name)}" type="${h(type)}" value="${safeValue}" ${required} ${lock}>`;
  return `<div class="formfield ${type==='textarea'?'full':''}"><label>${h(label)}</label>${control}</div>`;
}
function openForm(key, record = null) {
  if (!canWrite(key)) return notify('You do not have permission to change these records.', true);
  activeConfig = key;
  editingId = record?.id || '';
  $('#modalTitle').textContent = `${record?'Edit':'Add'} ${configs[key].title}`;
  $('#formgrid').innerHTML = configs[key].fields.map(field => inputFor(field, record?.[field[0]] ?? (field[0]==='id' ? nextId(key) : ''), field[0]==='id')).join('');
  $('#modalback').classList.add('show');
}
function editRecord(key, id) {
  id = decodeURIComponent(id);
  const record = db[key].find(row=>row.id===id);
  if (record) openForm(key, record);
}
async function persist() {
  const allowedDb=Object.fromEntries(Object.entries(db).filter(([key])=>pages.includes(key)));
  await api('/api/state', {method:'PUT', body:JSON.stringify({db:allowedDb})});
}
async function deleteRecord(key, id) {
  id = decodeURIComponent(id);
  if (!canWrite(key)) return notify('You do not have permission to change these records.', true);
  if (!window.confirm(`Delete ${id}? This cannot be undone.`)) return;
  const previous = db[key];
  db[key] = previous.filter(row=>row.id!==id);
  try { await persist(); render(); notify('Record deleted.'); }
  catch (error) { db[key] = previous; render(); notify(error.message || 'Could not delete the record.', true); }
}
function download(data, name, type) {
  const blob = new Blob([data], {type});
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href=url;
  anchor.download=name;
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),0);
}
function exportCSV(key) {
  const fields=configs[key].fields.map(field=>field[0]);
  const quote=value=>`"${String(value??'').replaceAll('"','""')}"`;
  const csv=[fields.map(quote).join(','),...(db[key]||[]).map(row=>fields.map(field=>quote(row[field])).join(','))].join('\r\n');
  download(csv,`${key}-data.csv`,'text/csv;charset=utf-8');
  notify('CSV export prepared.');
}
function exportAll() {
  const lines=['Module,Record'];
  moduleNames.forEach(key=>(db[key]||[]).forEach(record=>lines.push([key,JSON.stringify(record)].map(value=>`"${String(value).replaceAll('"','""')}"`).join(','))));
  download(lines.join('\r\n'),'digisolvo-workspace.csv','text/csv;charset=utf-8');
  notify('Workspace CSV export prepared.');
}
function exportAudit() {
  const lines=['Time,Action,Account,Changed by',...auditLogs.map(row=>[row.time,row.action,row.user,row.by].map(value=>`"${String(value||'').replaceAll('"','""')}"`).join(','))];
  download(lines.join('\r\n'),'team-access-audit.csv','text/csv;charset=utf-8');
  notify('Activity export prepared.');
}
function teamFormFields(member = {}) {
  const selected = new Set(member.permissions || []);
  const passwordLabel = member.id ? 'New password (leave blank to keep current)' : 'Initial password (at least 12 characters)';
  return `<div class="formfield"><label>Full name</label><input name="name" value="${h(member.name)}" required></div>
    <div class="formfield"><label>Work email</label><input name="email" type="email" value="${h(member.email)}" required></div>
    <div class="formfield"><label>Role</label><select name="role">${roleOptions.map(role=>`<option ${role===(member.role||'Staff')?'selected':''}>${role}</option>`).join('')}</select></div>
    <div class="formfield"><label>Status</label><select name="status">${['Active','Inactive'].map(status=>`<option ${status===(member.status||'Active')?'selected':''}>${status}</option>`).join('')}</select></div>
    <div class="formfield"><label>Department</label><input name="department" value="${h(member.department)}"></div>
    <div class="formfield"><label>Job title</label><input name="job_title" value="${h(member.jobTitle)}"></div>
    <div class="formfield"><label>Phone</label><input name="phone" value="${h(member.phone)}"></div>
    <div class="formfield"><label>${h(passwordLabel)}</label><input name="password" type="password" autocomplete="new-password" ${member.id?'':'required minlength="12"'}></div>
    <fieldset class="formfield full permission-field"><legend>Page permissions <span class="muted">(leave all unchecked to use role defaults)</span></legend><div class="permission-grid">${pageOptions.map(page=>`<label><input name="permissions" type="checkbox" value="${h(page)}" ${selected.has(page)?'checked':''}> ${h(labels[page])}</label>`).join('')}</div></fieldset>`;
}
function openTeamForm(member = {}) {
  if (user.role !== 'Admin') return notify('Only an Admin can manage team accounts.', true);
  activeConfig = 'teamUser';
  editingId = member.id || '';
  $('#modalTitle').textContent = member.id ? 'Edit team account' : 'Add team member';
  $('#formgrid').innerHTML = teamFormFields(member);
  $('#modalback').classList.add('show');
}
function editTeamUser(id) {
  const member=teamUsers.find(row=>row.id===id);
  if (member) openTeamForm(member);
}
async function deleteTeamUser(id) {
  const member=teamUsers.find(row=>row.id===id);
  if (!member || user.role!=='Admin') return;
  if (!window.confirm(`Delete the account for ${member.name}? This also signs them out and cannot be undone.`)) return;
  try {
    await api(`/api/team/${encodeURIComponent(id)}`,{method:'DELETE'});
    await loadWorkspace();
    notify('Team account deleted.');
  } catch (error) { notify(error.message, true); }
}
async function saveRecord(event) {
  event.preventDefault();
  const form=new FormData(event.currentTarget);
  if (activeConfig === 'teamUser') {
    const payload=Object.fromEntries(form.entries());
    payload.permissions=form.getAll('permissions');
    if (!payload.password) delete payload.password;
    try {
      await api(editingId?`/api/team/${encodeURIComponent(editingId)}`:'/api/team',{
        method:editingId?'PUT':'POST',
        body:JSON.stringify(payload)
      });
      $('#modalback').classList.remove('show');
      await loadWorkspace();
      notify(editingId?'Team account updated.':'Team account created.');
    } catch (error) { notify(error.message, true); }
    return;
  }
  const key=activeConfig;
  const record=Object.fromEntries(form.entries());
  configs[key].fields.forEach(field=>{if(field[2]==='number')record[field[0]]=Number(record[field[0]]||0);});
  const previous=db[key];
  db[key]=editingId?previous.map(row=>row.id===editingId?{...row,...record}:row):[record,...previous];
  try {
    await persist();
    $('#modalback').classList.remove('show');
    render();
    notify(editingId?'Record updated.':'Record added.');
  } catch (error) {
    db[key]=previous;
    notify(error.message || 'Could not save this record.', true);
  }
}
async function signOut() {
  try { await api('/api/logout',{method:'POST',body:'{}'}); }
  catch (error) { if (user) notify(error.message || 'Could not sign out.', true); }
  user=null;
  pages=[];
  db=emptyDb();
  teamUsers=[];
  auditLogs=[];
  $('#content').innerHTML='';
  $('#globalSearch').value='';
  $('#profileMenu').classList.remove('show');
  $('#loginEmail').value='';
  $('#loginPassword').value='';
  $('#loginPassword').type='password';
  $('#togglePassword').textContent='Show';
  $('#togglePassword').setAttribute('aria-label','Show password');
  $('#togglePassword').setAttribute('aria-pressed','false');
  showLoginMessage('');
  showLogin();
}
$('#nav').addEventListener('click',event=>{const button=event.target.closest('button[data-page]');if(button)go(button.dataset.page);});
$('#globalSearch').addEventListener('input',()=>{if(configs[current])render();});
$('#profileButton').addEventListener('click',()=>$('#profileMenu').classList.toggle('show'));
document.addEventListener('click',event=>{if(!event.target.closest('.profile-wrap'))$('#profileMenu').classList.remove('show');});
$('#cancelModal').addEventListener('click',()=>$('#modalback').classList.remove('show'));
$('#recordForm').addEventListener('submit',saveRecord);
$('#loginEmail').addEventListener('input',()=>showLoginMessage(''));
$('#loginPassword').addEventListener('input',()=>showLoginMessage(''));
$('#togglePassword').addEventListener('click',()=>{
  const password=$('#loginPassword');
  const visible=password.type==='password';
  password.type=visible?'text':'password';
  $('#togglePassword').textContent=visible?'Hide':'Show';
  $('#togglePassword').setAttribute('aria-label',visible?'Hide password':'Show password');
  $('#togglePassword').setAttribute('aria-pressed',String(visible));
});
$('#loginForm').addEventListener('submit',async event=>{
  event.preventDefault();
  showLoginMessage('');
  const button=$('#loginSubmit');
  const label=$('.login-submit-label');
  button.disabled=true;
  label.textContent='Checking account…';
  try {
    const payload={email:$('#loginEmail').value.trim(),password:$('#loginPassword').value};
    await api('/api/login',{method:'POST',body:JSON.stringify(payload)});
    setWorkspace(await api('/api/state'));
    $('#loginPassword').value='';
    current=pages.includes(current)?current:'overview';
    hideLogin();
    render();
    notify(`Signed in as ${user.name}.`);
  } catch (error) {
    showLoginMessage(error.message || 'Could not sign in. Check your connection and try again.');
  } finally {
    button.disabled=false;
    label.textContent='Enter workspace';
  }
});
(async()=>{
  try {
    const payload=await api('/api/session');
    if(payload.authenticated) {
      setWorkspace(payload);
      hideLogin();
      render();
    } else {
      showLogin();
    }
  } catch (error) {
    showLogin();
    if (error.message && !error.message.includes('sign in')) showLoginMessage(error.message);
  }
})();
