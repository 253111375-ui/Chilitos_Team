const API_URL = "http://localhost:3001/api";
const K_SESSION = "dulceria_pos_session";
const K_THEME = "dulceria_pos_theme";
const K_SIDEBAR_COLLAPSED = "dulceria_pos_sidebar_collapsed";

const load = (k, def) => {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; }
  catch { return def; }
};
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let currentUser = null;
let products = [];
let sales = [];
let closures = [];
let isDarkTheme = load(K_THEME, false);
let isSidebarCollapsed = load(K_SIDEBAR_COLLAPSED, false);

let invFilter = "todos";
let invQuery = "";
let pricingMode = "lote";
let newProdImage = "";
let editProdImage = "";
let saleQuickQuery = "";
let basket = [];
let repRange = "7d";
let histStatus = "todas";
let histQuery = "";
let editingId = null;

const displayedNumbers = new WeakMap();
const activeAnimFrames = new WeakMap();

const fmtMoney = (n) => "$" + Number(n || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (iso) => new Date(iso).toLocaleString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

async function apiRequest(path, options = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Error HTTP ${res.status}`);
  }
  return data;
}

async function refreshAllData() {
  const [prods, vtas, crrs] = await Promise.all([
    apiRequest("/productos"),
    apiRequest("/ventas"),
    apiRequest("/cierres")
  ]);
  products = Array.isArray(prods)
    ? prods.map((p) => ({
        ...p,
        name: p.nombre ?? p.name ?? "",
        image: p.imagen ?? p.image ?? ""
      }))
    : [];
  sales = Array.isArray(vtas) ? vtas : [];
  closures = Array.isArray(crrs) ? crrs : [];
}

function applySidebarCollapsed(collapsed) {
  isSidebarCollapsed = Boolean(collapsed);
  save(K_SIDEBAR_COLLAPSED, isSidebarCollapsed);
  const shell = document.getElementById("appShell");
  if (shell) shell.classList.toggle("sidebar-collapsed", isSidebarCollapsed);
}

document.getElementById("toggleCollapseBtn").addEventListener("click", () => {
  applySidebarCollapsed(true);
});

document.getElementById("floatingExpandBtn").addEventListener("click", () => {
  applySidebarCollapsed(false);
});

function setSidebarOpen(open) {
  const sideNav = document.getElementById("sideNav");
  const backdrop = document.getElementById("sidebarBackdrop");
  if (!sideNav || !backdrop) return;
  sideNav.classList.toggle("open", Boolean(open));
  backdrop.classList.toggle("open", Boolean(open));
}

document.querySelectorAll("[data-open-sidebar]").forEach((btn) => {
  btn.addEventListener("click", () => setSidebarOpen(true));
});
document.getElementById("closeSidebarBtn").addEventListener("click", () => setSidebarOpen(false));
document.getElementById("sidebarBackdrop").addEventListener("click", () => setSidebarOpen(false));

function applyTheme(dark) {
  isDarkTheme = Boolean(dark);
  document.documentElement.setAttribute("data-theme", isDarkTheme ? "dark" : "light");
  save(K_THEME, isDarkTheme);

  const btn = document.getElementById("darkModeToggle");
  const statusEl = document.getElementById("themeStatusText");
  const sideIcon = document.querySelector("#sideThemeBtn .footer-icon");
  const sideLabel = document.querySelector("#sideThemeBtn .footer-label");

  if (btn) {
    btn.classList.toggle("active", isDarkTheme);
    btn.setAttribute("aria-checked", String(isDarkTheme));
  }
  if (statusEl) {
    statusEl.textContent = isDarkTheme ? "Activado (tema oscuro rosa y azul)" : "Desactivado (tema claro)";
  }
  if (sideIcon) sideIcon.textContent = isDarkTheme ? "☀️" : "🌙";
  if (sideLabel) sideLabel.textContent = isDarkTheme ? "Modo claro" : "Modo oscuro";

  if (document.getElementById("screen-reportes").classList.contains("active")) {
    renderReports();
  }
}

document.getElementById("darkModeToggle").addEventListener("click", () => {
  applyTheme(!isDarkTheme);
});
document.getElementById("sideThemeBtn").addEventListener("click", () => {
  applyTheme(!isDarkTheme);
});

document.getElementById("resetDemoBtn").addEventListener("click", async () => {
  try {
    await refreshAllData();
    renderInventory();
    notify("Datos sincronizados con MySQL.");
  } catch (err) {
    notify(err.message);
  }
});

function animateNumber(el, targetValue, { isMoney = true, duration = 650 } = {}) {
  if (!el) return;
  const to = Number(targetValue || 0);
  const prevFrame = activeAnimFrames.get(el);
  if (prevFrame) cancelAnimationFrame(prevFrame);

  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const from = displayedNumbers.has(el) ? displayedNumbers.get(el) : 0;

  if (reduced || Math.abs(to - from) < 0.005) {
    displayedNumbers.set(el, to);
    el.textContent = isMoney ? fmtMoney(to) : String(Math.round(to));
    return;
  }

  const startTime = performance.now();
  const step = (now) => {
    const progress = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = from + (to - from) * eased;
    displayedNumbers.set(el, progress >= 1 ? to : current);
    el.textContent = isMoney ? fmtMoney(current) : String(Math.round(current));

    if (progress < 1) {
      activeAnimFrames.set(el, requestAnimationFrame(step));
    } else {
      activeAnimFrames.delete(el);
    }
  };

  activeAnimFrames.set(el, requestAnimationFrame(step));
}

function playSaleConfirmation(total, method, change) {
  const overlay = document.getElementById("saleSuccessOverlay");
  const amountEl = document.getElementById("confirmAmountText");
  const detailEl = document.getElementById("confirmDetailText");

  amountEl.textContent = fmtMoney(total);
  detailEl.textContent = method === "Efectivo"
    ? `Pagado en efectivo · Cambio: ${fmtMoney(change)}`
    : `Pagado con ${method} · Inventario actualizado`;

  overlay.classList.remove("open");
  void overlay.offsetWidth;
  overlay.classList.add("open");

  setTimeout(() => {
    overlay.classList.remove("open");
  }, 1250);
}

function renderThumbHtml(imgSrc) {
  return imgSrc
    ? `<img src="${imgSrc}" alt="Dulce" class="prod-thumb" />`
    : `<div class="prod-thumb-placeholder" aria-hidden="true">🍬</div>`;
}

function updateBoxPreview(boxEl, imgSrc) {
  boxEl.innerHTML = imgSrc ? `<img src="${imgSrc}" alt="Vista previa" />` : "🍬";
}

function attachImageHandlers(fileInputId, urlInputId, clearBtnId, previewBoxId, onChange) {
  const fileEl = document.getElementById(fileInputId);
  const urlEl = document.getElementById(urlInputId);
  const clearEl = document.getElementById(clearBtnId);
  const prevEl = document.getElementById(previewBoxId);

  fileEl.addEventListener("change", () => {
    const file = fileEl.files && fileEl.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      urlEl.value = "";
      onChange(String(reader.result || ""));
      updateBoxPreview(prevEl, String(reader.result || ""));
    };
    reader.readAsDataURL(file);
  });

  urlEl.addEventListener("input", () => {
    const val = urlEl.value.trim();
    onChange(val);
    updateBoxPreview(prevEl, val);
  });

  clearEl.addEventListener("click", () => {
    fileEl.value = "";
    urlEl.value = "";
    onChange("");
    updateBoxPreview(prevEl, "");
  });
}

attachImageHandlers("prodImageFile", "prodImageUrl", "clearNewImgBtn", "newProdImgPreview", (val) => { newProdImage = val; });
attachImageHandlers("editImageFile", "editImageUrl", "clearEditImgBtn", "editProdImgPreview", (val) => { editProdImage = val; });

function syncUserLabels(userObj, fallbackName = "admin") {
  const displayName = userObj?.nombre || userObj?.correo || fallbackName;
  const activeEl = document.getElementById("activeUserLabel");
  const sideEl = document.getElementById("sideUserLabel");
  const loginUserEl = document.getElementById("loginUser");
  const newUserEl = document.getElementById("newUsername");

  if (activeEl) activeEl.textContent = displayName;
  if (sideEl) sideEl.textContent = displayName;
  if (loginUserEl) loginUserEl.value = displayName;
  if (newUserEl) newUserEl.value = userObj?.nombre || displayName;
}

async function setAuthenticated(userObj) {
  currentUser = userObj;
  document.getElementById("loginScreen").style.display = "none";
  document.getElementById("appShell").classList.add("active");
  applySidebarCollapsed(isSidebarCollapsed);
  syncUserLabels(userObj);
  updateProductPreview();
  try {
    await refreshAllData();
    renderInventory();
  } catch (err) {
    notify(`Error al cargar datos: ${err.message}`);
  }
}

function showLoginScreen() {
  const prevName = currentUser?.nombre || currentUser?.correo || document.getElementById("loginUser")?.value || "";
  currentUser = null;
  setSidebarOpen(false);
  localStorage.removeItem(K_SESSION);
  sessionStorage.removeItem(K_SESSION);
  document.getElementById("appShell").classList.remove("active");
  document.getElementById("loginScreen").style.display = "flex";
  if (prevName) {
    document.getElementById("loginUser").value = prevName;
  }
  document.getElementById("loginPass").value = "";
  document.getElementById("loginError").classList.remove("show");
}

document.getElementById("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const username = document.getElementById("loginUser").value.trim();
  const password = document.getElementById("loginPass").value.trim();
  const remember = document.getElementById("rememberSession").checked;
  const errEl = document.getElementById("loginError");
  errEl.classList.remove("show");

  try {
    const data = await apiRequest("/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });
    const sessionObj = JSON.stringify({ user: data.user, at: Date.now() });
    if (remember) localStorage.setItem(K_SESSION, sessionObj);
    else sessionStorage.setItem(K_SESSION, sessionObj);
    await setAuthenticated(data.user);
  } catch (err) {
    errEl.textContent = err.message || "Usuario o contraseña incorrectos.";
    errEl.classList.add("show");
  }
});

const handleLogout = () => {
  switchTab("inventario");
  showLoginScreen();
};
document.getElementById("logoutBtn").addEventListener("click", handleLogout);
document.getElementById("sideLogoutBtn").addEventListener("click", handleLogout);

const changeCredentialsForm = document.getElementById("changeCredentialsForm");
if (changeCredentialsForm) {
  changeCredentialsForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const newUsername = document.getElementById("newUsername").value.trim();
    const currentPassword = document.getElementById("currentPassword").value;
    const newPassword = document.getElementById("newPassword").value;
    const confirmNewPassword = document.getElementById("confirmNewPassword").value;

    if (!newUsername || !currentPassword) {
      notify("Ingresa el usuario y tu contraseña actual.");
      return;
    }

    if (newPassword || confirmNewPassword) {
      if (newPassword.length < 4) {
        notify("La nueva contraseña debe tener al menos 4 caracteres.");
        return;
      }
      if (newPassword !== confirmNewPassword) {
        notify("La nueva contraseña y su confirmación no coinciden.");
        return;
      }
    }

    try {
      const data = await apiRequest("/usuario/credenciales", {
        method: "PUT",
        body: JSON.stringify({
          idUsuario: currentUser?.id_usuario || 1,
          newUsername,
          currentPassword,
          newPassword: newPassword || ""
        })
      });

      const updatedUser = data.user || { ...currentUser, nombre: newUsername };
      currentUser = updatedUser;

      if (localStorage.getItem(K_SESSION)) {
        localStorage.setItem(K_SESSION, JSON.stringify({ user: updatedUser, at: Date.now() }));
      }
      if (sessionStorage.getItem(K_SESSION)) {
        sessionStorage.setItem(K_SESSION, JSON.stringify({ user: updatedUser, at: Date.now() }));
      }

      syncUserLabels(updatedUser, newUsername);

      document.getElementById("currentPassword").value = "";
      document.getElementById("newPassword").value = "";
      document.getElementById("confirmNewPassword").value = "";

      notify(data.message || "Credenciales actualizadas.");
    } catch (err) {
      notify(err.message);
    }
  });
}

let feedbackTimer = null;
function notify(msg) {
  const el = document.getElementById("feedbackBox");
  el.classList.remove("show");
  void el.offsetWidth;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function switchTab(tab) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  const target = document.getElementById(`screen-${tab}`);
  void target.offsetWidth;
  target.classList.add("active");

  document.querySelectorAll(".side-nav-item").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });

  setSidebarOpen(false);

  if (tab === "inventario") renderInventory();
  if (tab === "agregar") updateProductPreview();
  if (tab === "ventas") { renderSaleQuickGrid(); populateSaleSelect(); renderBasket(); }
  if (tab === "resumen") renderSummary();
  if (tab === "reportes") renderReports();
  if (tab === "historial") renderHistory();
}

// 1. INVENTARIO
function getMarginPct(p) {
  const rev = p.units * p.unitPrice;
  return rev > 0 ? ((rev - p.cost) / rev) * 100 : 0;
}

function renderInventory() {
  const totalCost = products.reduce((a, p) => a + Number(p.cost || 0), 0);
  const totalRev = products.reduce((a, p) => a + Number(p.units || 0) * Number(p.unitPrice || 0), 0);
  const gain = totalRev - totalCost;
  const pct = totalRev > 0 ? ((gain / totalRev) * 100).toFixed(1) : "0.0";

  document.getElementById("invSubtitle").textContent = `${products.length} productos registrados`;
  document.getElementById("invProjGain").textContent = fmtMoney(gain);
  document.getElementById("invCost").textContent = fmtMoney(totalCost);
  document.getElementById("invRevenue").textContent = fmtMoney(totalRev);
  document.getElementById("invMarginPill").textContent = `↗ ${pct}%`;

  const q = invQuery.trim().toLowerCase();
  const filtered = products.filter((p) => {
    const okName = !q || p.name.toLowerCase().includes(q);
    const good = getMarginPct(p) >= 40;
    if (invFilter === "buen") return okName && good;
    if (invFilter === "bajo") return okName && !good;
    return okName;
  });

  document.getElementById("invVisibleCount").textContent = filtered.length;
  const list = document.getElementById("invList");
  list.innerHTML = filtered.length === 0 ? `<div class="empty-card">No hay productos con este filtro.</div>` : "";

  filtered.forEach((p, idx) => {
    const rev = p.units * p.unitPrice;
    const net = rev - p.cost;
    const good = getMarginPct(p) >= 40;
    const statusBadge = p.units <= 0
      ? `<span class="badge badge-out">Agotado</span>`
      : `<span class="badge ${good ? "badge-good" : "badge-low"}">${good ? "Buen margen" : "Margen bajo"}</span>`;

    const card = document.createElement("article");
    card.className = "card";
    card.style.animationDelay = `${Math.min(idx * 35, 240)}ms`;
    card.innerHTML = `
      <div class="card-top">
        <div class="prod-header-left">
          ${renderThumbHtml(p.image)}
          <div>
            <div class="prod-name">${p.name}</div>
            <div class="prod-sub">${p.units} unidades · ${fmtMoney(p.unitPrice)} c/u · Mín: ${p.minStock ?? 10}</div>
          </div>
        </div>
        ${statusBadge}
      </div>
      <div class="metrics-box">
        <div><div class="m-label">COSTO</div><div class="m-val">${fmtMoney(p.cost)}</div></div>
        <div><div class="m-label">CANTIDAD</div><div class="m-val">${p.units}</div></div>
        <div><div class="m-label">VENTA</div><div class="m-val">${fmtMoney(rev)}</div></div>
      </div>
      <div class="card-bottom">
        <div><div class="gain-label">Ganancia neta</div><div class="gain-val">${fmtMoney(net)}</div></div>
        <div class="icon-actions">
          <button type="button" class="icon-btn btn-edit" title="Editar producto">✎</button>
          <button type="button" class="icon-btn btn-del" title="Eliminar">🗑</button>
        </div>
      </div>
    `;

    card.querySelector(".btn-edit").addEventListener("click", () => {
      editingId = p.id;
      editProdImage = p.image || "";
      document.getElementById("editName").value = p.name;
      document.getElementById("editImageFile").value = "";
      document.getElementById("editImageUrl").value = p.image && !p.image.startsWith("data:") ? p.image : "";
      updateBoxPreview(document.getElementById("editProdImgPreview"), editProdImage);
      document.getElementById("editUnits").value = p.units;
      document.getElementById("editMinStock").value = p.minStock ?? 10;
      document.getElementById("editCost").value = p.cost;
      document.getElementById("editPrice").value = p.unitPrice;
      document.getElementById("editProductModal").classList.add("open");
    });

    card.querySelector(".btn-del").addEventListener("click", async () => {
      if (!confirm(`¿Eliminar "${p.name}" del inventario?`)) return;
      try {
        await apiRequest(`/productos/${p.id}`, { method: "DELETE" });
        await refreshAllData();
        renderInventory();
        notify(`"${p.name}" eliminado.`);
      } catch (err) {
        notify(err.message);
      }
    });

    list.appendChild(card);
  });
}

document.getElementById("editProductForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!editingId) return;
  const name = document.getElementById("editName").value.trim();
  const units = Math.max(0, parseInt(document.getElementById("editUnits").value, 10) || 0);
  const minStock = Math.max(0, parseInt(document.getElementById("editMinStock").value, 10) || 0);
  const unitPrice = Math.max(0, parseFloat(document.getElementById("editPrice").value) || 0);

  try {
    await apiRequest(`/productos/${editingId}`, {
      method: "PUT",
      body: JSON.stringify({ name, units, minStock, unitPrice, image: editProdImage })
    });
    document.getElementById("editProductModal").classList.remove("open");
    await refreshAllData();
    renderInventory();
    notify(`"${name}" actualizado en MySQL.`);
  } catch (err) {
    notify(err.message);
  }
});

document.getElementById("cancelEditBtn").addEventListener("click", () => {
  document.getElementById("editProductModal").classList.remove("open");
});

// 2. AGREGAR PRODUCTO
document.querySelectorAll(".sub-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".sub-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    pricingMode = btn.dataset.pricing;
    document.getElementById("loteInputs").style.display = pricingMode === "lote" ? "block" : "none";
    document.getElementById("piezaInputs").style.display = pricingMode === "pieza" ? "block" : "none";
    updateProductPreview();
  });
});

function readProductForm() {
  const name = document.getElementById("prodName").value.trim();
  const units = Math.max(0, parseInt(document.getElementById("prodQty").value, 10) || 0);
  const minStock = Math.max(0, parseInt(document.getElementById("prodMinStock").value, 10) || 10);
  let costTotal = 0, saleTotal = 0;

  if (pricingMode === "lote") {
    costTotal = Math.max(0, parseFloat(document.getElementById("costLot").value) || 0);
    saleTotal = Math.max(0, parseFloat(document.getElementById("saleLot").value) || 0);
  } else {
    costTotal = (Math.max(0, parseFloat(document.getElementById("costUnit").value) || 0)) * units;
    saleTotal = (Math.max(0, parseFloat(document.getElementById("saleUnit").value) || 0)) * units;
  }

  return {
    name,
    image: newProdImage,
    units,
    minStock,
    costTotal,
    unitPrice: units > 0 ? saleTotal / units : 0,
    unitCost: units > 0 ? costTotal / units : 0,
    gain: saleTotal - costTotal
  };
}

function updateProductPreview() {
  const { unitPrice, unitCost, gain } = readProductForm();
  document.getElementById("prevUnitPrice").textContent = fmtMoney(unitPrice);
  document.getElementById("prevUnitCost").textContent = fmtMoney(unitCost);
  document.getElementById("prevGain").textContent = fmtMoney(gain);
}

["prodName", "prodQty", "costLot", "saleLot", "costUnit", "saleUnit"].forEach((id) => {
  document.getElementById(id).addEventListener("input", updateProductPreview);
});

document.getElementById("productForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { name, image, units, minStock, costTotal, unitPrice } = readProductForm();
  if (!name || units <= 0) return;

  try {
    await apiRequest("/productos", {
      method: "POST",
      body: JSON.stringify({
        name,
        image,
        units,
        minStock,
        cost: Number(costTotal.toFixed(2)),
        unitPrice: Number(unitPrice.toFixed(2)),
        idCategoria: 1,
        idUsuario: currentUser?.id_usuario || 1
      })
    });
    e.target.reset();
    newProdImage = "";
    updateBoxPreview(document.getElementById("newProdImgPreview"), "");
    document.getElementById("prodMinStock").value = 10;
    updateProductPreview();
    await refreshAllData();
    notify(`"${name}" guardado en MySQL.`);
  } catch (err) {
    notify(err.message);
  }
});

// 3. VENTAS
function populateSaleSelect() {
  const sel = document.getElementById("saleProduct");
  const prevVal = sel.value;
  sel.innerHTML = "";
  products.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = `${p.name} (${p.units} pzas · ${fmtMoney(p.unitPrice)} c/u)`;
    sel.appendChild(opt);
  });
  if (prevVal && products.some((p) => String(p.id) === String(prevVal))) {
    sel.value = prevVal;
  }
}

function renderSaleQuickGrid() {
  const grid = document.getElementById("saleQuickGrid");
  const q = saleQuickQuery.trim().toLowerCase();
  const list = products.filter((p) => !q || p.name.toLowerCase().includes(q));
  grid.innerHTML = "";

  list.forEach((p) => {
    const inBasket = basket.find((b) => b.productId === p.id)?.units || 0;
    const available = Math.max(0, p.units - inBasket);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quick-candy-btn";
    btn.disabled = available <= 0;
    btn.innerHTML = `
      ${renderThumbHtml(p.image)}
      <div style="min-width:0;">
        <div style="font-weight:700; font-size:0.9rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${p.name}</div>
        <div class="prod-sub" style="font-size:0.78rem;">${fmtMoney(p.unitPrice)} · ${available} disp.</div>
      </div>
    `;
    btn.addEventListener("click", () => {
      document.getElementById("saleProduct").value = p.id;
      addUnitsToBasket(p.id, 1);
    });
    grid.appendChild(btn);
  });
}

function getBasketMetrics() {
  let pieces = 0, total = 0, gain = 0;
  basket.forEach((b) => {
    const p = products.find((x) => x.id === b.productId);
    if (!p) return;
    const uCost = p.units > 0 ? p.cost / p.units : 0;
    pieces += b.units;
    total += b.units * p.unitPrice;
    gain += b.units * (p.unitPrice - uCost);
  });
  return { pieces, total, gain };
}

function renderBasket() {
  const list = document.getElementById("basketList");
  const sel = document.getElementById("saleProduct");
  const prod = products.find((x) => x.id === Number(sel.value));
  const inBasket = prod ? (basket.find((b) => b.productId === prod.id)?.units || 0) : 0;
  const available = prod ? Math.max(0, prod.units - inBasket) : 0;

  document.getElementById("stockHint").textContent = prod
    ? `Disponible para agregar: ${available} de ${prod.units} piezas`
    : "";

  list.innerHTML = basket.length === 0
    ? `<div class="empty-card" style="padding: 12px;">Agrega uno o más dulces al ticket.</div>`
    : "";

  basket.forEach((b) => {
    const p = products.find((x) => x.id === b.productId);
    if (!p) return;
    const row = document.createElement("div");
    row.className = "basket-item";
    row.innerHTML = `
      <div style="display:flex; align-items:center; gap:10px;">
        ${renderThumbHtml(p.image)}
        <div>
          <strong>${p.name}</strong>
          <div class="prod-sub">${b.units} pzas × ${fmtMoney(p.unitPrice)} = ${fmtMoney(b.units * p.unitPrice)}</div>
        </div>
      </div>
      <button type="button" class="btn-sm btn-cancel">Quitar</button>
    `;
    row.querySelector("button").addEventListener("click", () => {
      basket = basket.filter((x) => x.productId !== b.productId);
      renderSaleQuickGrid();
      renderBasket();
    });
    list.appendChild(row);
  });

  const { pieces, total, gain } = getBasketMetrics();
  const method = document.getElementById("saleMethod").value;
  document.getElementById("cashReceivedRow").style.display = method === "Efectivo" ? "flex" : "none";

  const received = parseFloat(document.getElementById("saleReceived").value) || 0;
  const diff = received - total;
  const errEl = document.getElementById("stockError");
  const btn = document.getElementById("submitSaleBtn");

  document.getElementById("basketPiecesDisp").textContent = pieces;
  document.getElementById("basketTotalDisp").textContent = fmtMoney(total);
  document.getElementById("basketGainDisp").textContent = fmtMoney(gain);

  if (pieces <= 0) {
    document.getElementById("basketChangeDisp").textContent = "$0.00";
    errEl.textContent = "";
    btn.disabled = true;
  } else if (method === "Efectivo" && diff < 0) {
    document.getElementById("basketChangeDisp").textContent = `Faltan ${fmtMoney(Math.abs(diff))}`;
    errEl.textContent = "El monto recibido es menor al total.";
    btn.disabled = true;
  } else {
    document.getElementById("basketChangeDisp").textContent = method === "Efectivo" ? fmtMoney(diff) : "$0.00";
    errEl.textContent = "";
    btn.disabled = false;
  }
}

function addUnitsToBasket(productId, qty) {
  const prod = products.find((x) => x.id === Number(productId));
  if (!prod) return;
  const existing = basket.find((b) => b.productId === prod.id);
  const nextUnits = (existing ? existing.units : 0) + qty;
  if (nextUnits > prod.units) {
    notify(`Solo hay ${prod.units} piezas disponibles de ${prod.name}.`);
    return;
  }
  if (existing) existing.units = nextUnits;
  else basket.push({ productId: prod.id, units: qty });

  const { total } = getBasketMetrics();
  if (!document.getElementById("saleReceived").value) {
    document.getElementById("saleReceived").value = total.toFixed(2);
  }
  renderSaleQuickGrid();
  renderBasket();
}

document.getElementById("saleQuickSearch").addEventListener("input", (e) => {
  saleQuickQuery = e.target.value;
  renderSaleQuickGrid();
});

document.getElementById("addToBasketBtn").addEventListener("click", () => {
  const prodId = Number(document.getElementById("saleProduct").value);
  const qty = Math.max(1, parseInt(document.getElementById("salePieces").value, 10) || 1);
  addUnitsToBasket(prodId, qty);
  document.getElementById("salePieces").value = 1;
});

["saleProduct", "saleMethod", "saleReceived"].forEach((id) => {
  document.getElementById(id).addEventListener("change", renderBasket);
  document.getElementById(id).addEventListener("input", renderBasket);
});

document.getElementById("submitSaleBtn").addEventListener("click", async () => {
  if (basket.length === 0) return;
  const method = document.getElementById("saleMethod").value;
  const { total } = getBasketMetrics();
  const received = method === "Efectivo" ? Math.max(total, parseFloat(document.getElementById("saleReceived").value) || total) : total;
  const change = method === "Efectivo" ? Number((received - total).toFixed(2)) : 0;

  try {
    await apiRequest("/ventas", {
      method: "POST",
      body: JSON.stringify({
        items: basket,
        paymentMethod: method,
        idUsuario: currentUser?.id_usuario || 1
      })
    });

    basket = [];
    document.getElementById("saleReceived").value = "";
    await refreshAllData();
    populateSaleSelect();
    renderSaleQuickGrid();
    renderBasket();
    playSaleConfirmation(total, method, change);
    notify(`Venta cobrada por ${fmtMoney(total)}.`);
  } catch (err) {
    notify(err.message);
  }
});

// 4. RESUMEN
function isToday(iso) {
  const d = new Date(iso), now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

function renderSummary() {
  const active = sales.filter((s) => (s.status || "completada") !== "cancelada");
  const todaySales = active.filter((s) => s.date && isToday(s.date));

  const todayGainVal = todaySales.reduce((a, s) => a + (s.gain || 0), 0);
  const todayIncomeVal = todaySales.reduce((a, s) => a + (s.total || 0), 0);
  const todayPiecesVal = todaySales.reduce((a, s) => a + (s.units || 0), 0);

  animateNumber(document.getElementById("todayGain"), todayGainVal, { isMoney: true, duration: 700 });
  animateNumber(document.getElementById("todayIncome"), todayIncomeVal, { isMoney: true, duration: 650 });
  animateNumber(document.getElementById("todayPieces"), todayPiecesVal, { isMoney: false, duration: 550 });

  const cashToday = todaySales.filter((s) => (s.paymentMethod || "Efectivo") === "Efectivo").reduce((a, s) => a + (s.total || 0), 0);
  const digitalToday = todaySales.filter((s) => (s.paymentMethod || "Efectivo") !== "Efectivo").reduce((a, s) => a + (s.total || 0), 0);
  animateNumber(document.getElementById("todayCash"), cashToday, { isMoney: true, duration: 600 });
  animateNumber(document.getElementById("todayDigital"), digitalToday, { isMoney: true, duration: 600 });

  animateNumber(document.getElementById("totalSold"), active.reduce((a, s) => a + (s.total || 0), 0), { isMoney: true, duration: 700 });
  animateNumber(document.getElementById("accumGain"), active.reduce((a, s) => a + (s.gain || 0), 0), { isMoney: true, duration: 700 });

  const stockInv = products.reduce((a, p) => a + (p.cost || 0), 0);
  const stockSale = products.reduce((a, p) => a + (p.units || 0) * (p.unitPrice || 0), 0);
  animateNumber(document.getElementById("stockInv"), stockInv, { isMoney: true, duration: 650 });
  animateNumber(document.getElementById("gainToSell"), stockSale - stockInv, { isMoney: true, duration: 650 });

  const threshold = Number(document.getElementById("restockThresholdSelect").value) || 10;
  const low = products.filter((p) => Number(p.units) <= threshold);
  document.getElementById("restockList").innerHTML = low.length === 0
    ? `<div class="empty-card">Todo tu inventario supera el umbral de ${threshold} piezas.</div>`
    : low.map((p) => `
        <div class="restock-card">
          <div class="prod-header-left">
            ${renderThumbHtml(p.image)}
            <div><div class="prod-name">${p.name}</div><div class="prod-sub">${fmtMoney(p.unitPrice)} c/u</div></div>
          </div>
          <span class="badge ${p.units <= 0 ? "badge-out" : "badge-low"}">${p.units} pzas</span>
        </div>
      `).join("");
}

// 5. REPORTES
function renderReports() {
  const active = sales.filter((s) => (s.status || "completada") !== "cancelada");
  const now = new Date();
  const sevenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);

  const scoped = active.filter((s) => {
    if (!s.date) return repRange === "todo";
    const sd = new Date(s.date);
    if (repRange === "hoy") return isToday(s.date);
    if (repRange === "7d") return sd >= sevenDaysAgo;
    return true;
  });

  const income = scoped.reduce((a, s) => a + (s.total || 0), 0);
  const profit = scoped.reduce((a, s) => a + (s.gain || 0), 0);
  const cost = Math.max(0, income - profit);

  document.getElementById("repSalesCount").textContent = `${scoped.length} ${scoped.length === 1 ? "venta registrada" : "ventas registradas"}`;
  document.getElementById("repIncome").textContent = fmtMoney(income);
  document.getElementById("repCost").textContent = fmtMoney(cost);
  document.getElementById("repProfit").textContent = fmtMoney(profit);

  const styles = getComputedStyle(document.documentElement);
  const incColor = styles.getPropertyValue("--income").trim() || "#1d5bf0";
  const profColor = styles.getPropertyValue("--pink").trim() || "#ec4899";
  const emptyInc = styles.getPropertyValue("--chart-empty-inc").trim() || "#dbeafe";
  const emptyProf = styles.getPropertyValue("--chart-empty-prof").trim() || "#fce7f3";
  const lineColor = styles.getPropertyValue("--chart-line").trim() || "#eadff2";
  const mutedColor = styles.getPropertyValue("--muted").trim() || "#667085";

  const letters = ["D", "L", "M", "M", "J", "V", "S"];
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const ds = active.filter((s) => {
      if (!s.date) return false;
      const sd = new Date(s.date);
      return sd.getFullYear() === d.getFullYear() && sd.getMonth() === d.getMonth() && sd.getDate() === d.getDate();
    });
    days.push({
      label: letters[d.getDay()],
      dateStr: d.toLocaleDateString("es-MX", { weekday: "short", day: "numeric" }),
      inc: ds.reduce((a, s) => a + (s.total || 0), 0),
      prof: ds.reduce((a, s) => a + (s.gain || 0), 0)
    });
  }

  const svg = document.getElementById("weekChart");
  const detail = document.getElementById("dayDetail");
  svg.innerHTML = "";
  const baseY = 152, maxV = Math.max(10, ...days.map((d) => Math.max(d.inc, d.prof)));
  const colW = (460 - 32) / 7;

  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  line.setAttribute("x1", "16"); line.setAttribute("y1", String(baseY));
  line.setAttribute("x2", "444"); line.setAttribute("y2", String(baseY));
  line.setAttribute("stroke", lineColor); line.setAttribute("stroke-width", "1.5");
  svg.appendChild(line);

  days.forEach((day, idx) => {
    const cx = 16 + colW * idx + colW / 2;
    const h1 = Math.max(5, (day.inc / maxV) * 120);
    const h2 = Math.max(5, (day.prof / maxV) * 120);
    const has = day.inc > 0 || day.prof > 0;

    const r1 = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    r1.setAttribute("x", String(cx - 12)); r1.setAttribute("y", String(has ? baseY - h1 : baseY - 5));
    r1.setAttribute("width", "10"); r1.setAttribute("height", String(has ? h1 : 5));
    r1.setAttribute("rx", "4"); r1.setAttribute("fill", has ? incColor : emptyInc);
    svg.appendChild(r1);

    const r2 = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    r2.setAttribute("x", String(cx + 2)); r2.setAttribute("y", String(has ? baseY - h2 : baseY - 5));
    r2.setAttribute("width", "10"); r2.setAttribute("height", String(has ? h2 : 5));
    r2.setAttribute("rx", "4"); r2.setAttribute("fill", has ? profColor : emptyProf);
    svg.appendChild(r2);

    const txt = document.createElementNS("http://www.w3.org/2000/svg", "text");
    txt.setAttribute("x", String(cx)); txt.setAttribute("y", String(baseY + 20));
    txt.setAttribute("text-anchor", "middle"); txt.setAttribute("fill", mutedColor);
    txt.setAttribute("font-size", "12"); txt.setAttribute("font-weight", "600");
    txt.textContent = day.label;
    svg.appendChild(txt);

    const hit = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    hit.setAttribute("x", String(16 + colW * idx)); hit.setAttribute("y", "10");
    hit.setAttribute("width", String(colW)); hit.setAttribute("height", "170");
    hit.setAttribute("fill", "transparent"); hit.style.cursor = "pointer";
    const show = () => { detail.textContent = `${day.dateStr} · Ingreso: ${fmtMoney(day.inc)} · Ganancia: ${fmtMoney(day.prof)}`; };
    hit.addEventListener("mouseenter", show);
    hit.addEventListener("click", show);
    svg.appendChild(hit);
  });

  const gainsEl = document.getElementById("productGainsList");
  if (scoped.length === 0) {
    gainsEl.innerHTML = `<div class="empty-card">Aún no hay ventas en este periodo. Registra una en <strong>Ventas</strong>.</div>`;
    return;
  }

  const map = new Map();
  scoped.forEach((s) => {
    const lines = Array.isArray(s.items) && s.items.length
      ? s.items
      : [{ productName: s.productName || "Dulce", units: s.units || 0, gain: s.gain || 0, image: "" }];
    lines.forEach((ln) => {
      const prodMatch = products.find((p) => p.name === ln.productName);
      const cur = map.get(ln.productName) || { name: ln.productName, units: 0, gain: 0, image: ln.image || prodMatch?.image || "" };
      cur.units += ln.units || 0;
      cur.gain += ln.gain || 0;
      if (!cur.image && (ln.image || prodMatch?.image)) cur.image = ln.image || prodMatch.image;
      map.set(ln.productName, cur);
    });
  });

  gainsEl.innerHTML = [...map.values()]
    .sort((a, b) => b.gain - a.gain)
    .map((p) => `
      <div class="restock-card">
        <div class="prod-header-left">
          ${renderThumbHtml(p.image)}
          <div><div class="prod-name">${p.name}</div><div class="prod-sub">${p.units} piezas vendidas</div></div>
        </div>
        <strong style="color: var(--pink-dark); font-size: 1.05rem;">${fmtMoney(p.gain)}</strong>
      </div>
    `).join("");
}

// 6. HISTORIAL, TICKET Y CIERRE DE CAJA
function openSaleTicket(s) {
  const isCancel = (s.status || "completada") === "cancelada";
  document.getElementById("ticketMeta").textContent =
    `Folio #${String(s.id).slice(-6)} · ${fmtDate(s.date)} · ${isCancel ? "CANCELADA" : "COMPLETADA"}`;

  const lines = Array.isArray(s.items) && s.items.length
    ? s.items
    : [{ productName: s.productName, units: s.units, unitPrice: s.total / Math.max(1, s.units), image: "" }];

  document.getElementById("ticketBody").innerHTML = lines.map((ln) => {
    const prodMatch = products.find((p) => p.id === ln.productId || p.name === ln.productName);
    const img = ln.image || prodMatch?.image || "";
    return `
      <div class="ticket-line">
        <span style="display:flex; align-items:center; gap:8px;">
          ${renderThumbHtml(img)}
          <span><strong>${ln.productName}</strong> (${ln.units} × ${fmtMoney(ln.unitPrice)})</span>
        </span>
        <strong>${fmtMoney(ln.units * ln.unitPrice)}</strong>
      </div>
    `;
  }).join("");

  const method = s.paymentMethod || "Efectivo";
  document.getElementById("ticketExtra").innerHTML = `
    <div class="ticket-line"><span>Método de pago</span><strong>${method}</strong></div>
    ${method === "Efectivo" ? `
      <div class="ticket-line"><span>Recibido</span><span>${fmtMoney(s.amountReceived ?? s.total)}</span></div>
      <div class="ticket-line"><span>Cambio</span><span>${fmtMoney(s.change ?? 0)}</span></div>
    ` : ""}
  `;

  document.getElementById("ticketTotal").textContent = fmtMoney(s.total);
  document.getElementById("ticketModal").classList.add("open");
}

function renderHistory() {
  document.getElementById("histSub").textContent = `${sales.length} ${sales.length === 1 ? "venta registrada" : "ventas registradas"}`;

  const q = histQuery.trim().toLowerCase();
  const filtered = [...sales].reverse().filter((s) => {
    const st = s.status || "completada";
    const okSt = histStatus === "todas" || st === histStatus;
    const okQ = !q || (s.productName && s.productName.toLowerCase().includes(q)) || String(s.id).slice(-6).includes(q);
    return okSt && okQ;
  });

  const list = document.getElementById("salesList");
  list.innerHTML = filtered.length === 0 ? `<div class="empty-card">No hay ventas para mostrar.</div>` : "";

  filtered.forEach((s, idx) => {
    const isCancel = (s.status || "completada") === "cancelada";
    const firstImg = Array.isArray(s.items) && s.items[0]?.image
      ? s.items[0].image
      : (products.find((p) => p.id === s.productId)?.image || "");

    const card = document.createElement("article");
    card.className = `card sale-card ${isCancel ? "cancelled" : ""}`;
    card.style.animationDelay = `${Math.min(idx * 35, 240)}ms`;
    card.innerHTML = `
      <div class="card-top">
        <div class="prod-header-left">
          ${renderThumbHtml(firstImg)}
          <div>
            <div class="prod-name">${s.productName} · ${s.units} pzas</div>
            <div class="prod-sub">Folio #${String(s.id).slice(-6)} · ${fmtDate(s.date)} · ${s.paymentMethod || "Efectivo"}${s.closed ? " · Cerrada" : ""}</div>
          </div>
        </div>
        <span class="badge ${isCancel ? "badge-cancel" : "badge-good"}">${isCancel ? "Cancelada" : "Completada"}</span>
      </div>
      <div class="sale-mid">
        <span class="sale-total">${fmtMoney(s.total)}</span>
        <span class="sale-gain">Ganancia: ${fmtMoney(s.gain)}</span>
      </div>
      <div class="sale-actions">
        <button type="button" class="btn-sm btn-ticket">Ver ticket</button>
      </div>
    `;

    card.querySelector(".btn-ticket").addEventListener("click", () => openSaleTicket(s));
    list.appendChild(card);
  });

  document.getElementById("closuresList").innerHTML = closures.length === 0
    ? `<div class="empty-card">Sin cierres de caja registrados aún.</div>`
    : closures.map((c) => `
        <div class="restock-card">
          <div>
            <strong>${fmtDate(c.date)}</strong>
            <div class="prod-sub">${c.salesCount} ventas · ${c.pieces} pzas${c.note ? ` · ${c.note}` : ""}</div>
          </div>
          <div style="text-align: right;">
            <strong style="color: var(--primary);">${fmtMoney(c.income)}</strong>
            <div class="prod-sub">Dif: ${fmtMoney(c.diff || 0)}</div>
          </div>
        </div>
      `).join("");
}

function getOpenSalesForClosure() {
  return sales.filter((s) => (s.status || "completada") !== "cancelada" && !s.closed);
}

function updateClosureCalc() {
  const open = getOpenSalesForClosure();
  const income = open.reduce((a, s) => a + (s.total || 0), 0);
  const gain = open.reduce((a, s) => a + (s.gain || 0), 0);
  const cashSales = open.filter((s) => (s.paymentMethod || "Efectivo") === "Efectivo").reduce((a, s) => a + (s.total || 0), 0);
  const opening = Math.max(0, parseFloat(document.getElementById("clsOpening").value) || 0);
  const counted = Math.max(0, parseFloat(document.getElementById("clsCounted").value) || 0);
  const expectedCash = opening + cashSales;
  const diff = counted - expectedCash;

  document.getElementById("clsSalesCount").textContent = open.length;
  document.getElementById("clsIncome").textContent = fmtMoney(income);
  document.getElementById("clsExpectedCash").textContent = fmtMoney(expectedCash);
  document.getElementById("clsGain").textContent = fmtMoney(gain);
  document.getElementById("clsDiff").textContent = fmtMoney(diff);
  document.getElementById("clsDiff").style.color = diff < 0 ? "var(--danger-text)" : "var(--pink-dark)";
  document.getElementById("confirmClosureBtn").disabled = open.length === 0;
}

document.getElementById("openClosureBtn").addEventListener("click", () => {
  const open = getOpenSalesForClosure();
  if (open.length === 0) {
    notify("No hay ventas completadas pendientes por cerrar.");
    return;
  }
  const cashSales = open.filter((s) => (s.paymentMethod || "Efectivo") === "Efectivo").reduce((a, s) => a + (s.total || 0), 0);
  document.getElementById("clsOpening").value = "0.00";
  document.getElementById("clsCounted").value = cashSales.toFixed(2);
  document.getElementById("clsNote").value = "";
  updateClosureCalc();
  document.getElementById("closureModal").classList.add("open");
});

["clsOpening", "clsCounted"].forEach((id) => {
  document.getElementById(id).addEventListener("input", updateClosureCalc);
});

document.getElementById("cancelClosureBtn").addEventListener("click", () => {
  document.getElementById("closureModal").classList.remove("open");
});

document.getElementById("closureForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const open = getOpenSalesForClosure();
  if (open.length === 0) return;

  const opening = Math.max(0, parseFloat(document.getElementById("clsOpening").value) || 0);
  const counted = Math.max(0, parseFloat(document.getElementById("clsCounted").value) || 0);
  const note = document.getElementById("clsNote").value.trim();

  try {
    await apiRequest("/cierres", {
      method: "POST",
      body: JSON.stringify({
        idUsuario: currentUser?.id_usuario || 1,
        fondoInicial: opening,
        efectivoContado: counted,
        nota
      })
    });
    document.getElementById("closureModal").classList.remove("open");
    await refreshAllData();
    renderHistory();
    notify(`Cierre de caja guardado (${open.length} ventas).`);
  } catch (err) {
    notify(err.message);
  }
});

document.querySelectorAll(".side-nav-item").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});
document.getElementById("quickAddBtn").addEventListener("click", () => switchTab("agregar"));
document.getElementById("invSearch").addEventListener("input", (e) => { invQuery = e.target.value; renderInventory(); });
document.querySelectorAll(".inv-chip").forEach((c) => {
  c.addEventListener("click", () => {
    document.querySelectorAll(".inv-chip").forEach((x) => x.classList.remove("active"));
    c.classList.add("active");
    invFilter = c.dataset.filter;
    renderInventory();
  });
});

document.getElementById("restockThresholdSelect").addEventListener("change", renderSummary);

document.querySelectorAll(".rep-chip").forEach((c) => {
  c.addEventListener("click", () => {
    document.querySelectorAll(".rep-chip").forEach((x) => x.classList.remove("active"));
    c.classList.add("active");
    repRange = c.dataset.range;
    renderReports();
  });
});

document.getElementById("histSearch").addEventListener("input", (e) => { histQuery = e.target.value; renderHistory(); });
document.querySelectorAll(".hist-chip").forEach((c) => {
  c.addEventListener("click", () => {
    document.querySelectorAll(".hist-chip").forEach((x) => x.classList.remove("active"));
    c.classList.add("active");
    histStatus = c.dataset.status;
    renderHistory();
  });
});

document.getElementById("closeTicketBtn").addEventListener("click", () => {
  document.getElementById("ticketModal").classList.remove("open");
});
document.getElementById("printTicketBtn").addEventListener("click", () => window.print());

applyTheme(isDarkTheme);

const savedSession = load(K_SESSION, null) || (() => {
  try { const s = sessionStorage.getItem(K_SESSION); return s ? JSON.parse(s) : null; }
  catch { return null; }
})();

if (savedSession && savedSession.user) {
  setAuthenticated(savedSession.user);
} else {
  showLoginScreen();
}