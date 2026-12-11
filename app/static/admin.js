const loginView = document.querySelector("#login-view");
const dashboardView = document.querySelector("#dashboard-view");
const loginForm = document.querySelector("#admin-login-form");
const setupForm = document.querySelector("#admin-setup-form");
const passwordModal = document.querySelector("#password-modal");
const availabilityBookingModal = document.querySelector("#availability-booking-modal");
const bookingModal = document.querySelector("#booking-modal");
const bookingEditForm = document.querySelector("#booking-edit-form");
const offlineBookingModal = document.querySelector("#offline-booking-modal");
const offlineBookingForm = document.querySelector("#offline-booking-form");
const bookingFilters = document.querySelector("#booking-filters");
const bookingColumnsButton = document.querySelector("#booking-columns-button");
const bookingColumnsPanel = document.querySelector("#booking-columns-panel");
const availabilityFilters = document.querySelector("#availability-filters");
const availabilityBlockForm = document.querySelector("#availability-block-form");
const collaborationModal = document.querySelector("#collaboration-modal");
const collaborationDetailsForm = document.querySelector("#collaboration-details-form");
const slotContextMenu = document.querySelector("#slot-context-menu");
const unblockSlotAction = document.querySelector("#unblock-slot-action");
const alertCenter = document.querySelector("#alert-center");
const alertBell = document.querySelector("#alert-bell");
const alertList = document.querySelector("#alert-list");
const desktopAlertsButton = document.querySelector("#desktop-alerts-button");
const accountMenuButton = document.querySelector("#account-menu-button");
const accountMenuPanel = document.querySelector("#account-menu-panel");
const dashboardHomeLink = document.querySelector("#dashboard-home-link");
const overviewMenuToggle = document.querySelector("#overview-menu-toggle");
const overviewSubmenu = document.querySelector("#overview-submenu");
const settingsMenuToggle = document.querySelector("#settings-menu-toggle");
const settingsSubmenu = document.querySelector("#settings-submenu");
const fundsOverviewFilters = document.querySelector("#funds-overview-filters");
const bookingsOverviewFilters = document.querySelector("#bookings-overview-filters");
const bookingsUpcomingFrom = document.querySelector("#bookings-upcoming-from");
const bookingsUpcomingTo = document.querySelector("#bookings-upcoming-to");
const bookingsUtilisationMonth = document.querySelector("#bookings-utilisation-month");
const bookingsUtilisationYear = document.querySelector("#bookings-utilisation-year");
const bookingsPurposeMonth = document.querySelector("#bookings-purpose-month");
const bookingsPurposeYear = document.querySelector("#bookings-purpose-year");
const bookingsDemandMonth = document.querySelector("#bookings-demand-month");
const bookingsConversionMonth = document.querySelector("#bookings-conversion-month");
const bookingsCapacityMonth = document.querySelector("#bookings-capacity-month");
const customersOverviewFilters = document.querySelector("#customers-overview-filters");
const customersMonth = document.querySelector("#customers-month");
const unavailabilityOverviewFilters = document.querySelector("#unavailability-overview-filters");
const staffUserForm = document.querySelector("#staff-user-form");
const staffUsersList = document.querySelector("#staff-users-list");
const announcementSettingsForm = document.querySelector("#announcement-settings-form");
const announcementSettingsPreview = document.querySelector("#announcement-settings-preview");
const dashboardOperationLoader = document.querySelector("#dashboard-operation-loader");
let adminBookings = [];
let studioSettings = [];
let currentAdminRole = "staff";
let alertPollTimer = null;
let alertsPayload = { unread_count: 0, new_bookings: [], operational: [] };
let alertFilter = "all";
let availabilityRequestToken = 0;
let availabilityRequestController = null;
let currentAvailabilityDay = null;
let collaborationRecords = new Map();
let contextSlot = null;
let bookingEditAvailabilityRequestToken = 0;
let bookingEditAvailabilityRequestController = null;
let currentBookingEditDay = null;
let fundsRequestToken = 0;
let fundsRequestController = null;
let bookingsOverviewRequestToken = 0;
let bookingsOverviewRequestController = null;
let customersOverviewRequestToken = 0;
let customersOverviewRequestController = null;
let unavailabilityRequestToken = 0;
let unavailabilityRequestController = null;
const overviewPanelControllers = new Map();
let bookingsRequestToken = 0;
let bookingsRequestController = null;
let dashboardOperationCount = 0;
const dashboardMessageTimers = new WeakMap();
const MAX_BLOCK_DURATION_HOURS = 12;
const BOOKING_COLUMN_STORAGE_KEY = "ynf_admin_booking_columns_v2";
const BOOKING_COLUMNS = ["schedule", "customer", "purpose", "payment", "status", "reference", "terms", "value", "actions"];
const DEFAULT_BOOKING_COLUMNS = ["schedule", "customer", "purpose", "payment", "status", "actions"];
const LOCKED_BOOKING_COLUMNS = new Set(["actions"]);
const PAYMENT_METHODS_BY_FLOW = {
  pay_at_studio: [
    ["cash", "Cash"], ["upi", "UPI"], ["card", "Card"],
    ["bank_transfer", "Bank transfer"], ["cheque", "Cheque"], ["other", "Other"],
  ],
  pay_now: [
    ["upi", "UPI"], ["card", "Card"], ["netbanking", "Net banking"],
    ["wallet", "Wallet"], ["bank_transfer", "Bank transfer"], ["other", "Other"],
  ],
};
let visibleBookingColumns = loadBookingColumnPreferences();
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const adminNavLinks = Array.from(document.querySelectorAll(".admin-shell aside nav a[href^='#']"));
const adminSections = Array.from(document.querySelectorAll(".admin-shell > main > section[id]"));
const OVERVIEW_SUBSECTION_IDS = new Set(["funds", "overview-bookings", "customers", "unavailability"]);
const SETTINGS_SUBSECTION_IDS = new Set(["staff-access", "studio-catalogue", "announcement-bar-settings"]);

function safe(value) {
  const element = document.createElement("span");
  element.textContent = value ?? "";
  return element.innerHTML;
}

function safeAttr(value) {
  return safe(value).replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function paymentFlowLabel(value) {
  return value === "pay_now" ? "Online" : "Pay at studio";
}

function readableLabel(value, fallback = "Not available") {
  if (!value) return fallback;
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function syncPaymentMethodSelect(paymentMode, methodSelect, selected = "") {
  const methods = PAYMENT_METHODS_BY_FLOW[paymentMode] || [];
  const selectedIsKnown = methods.some(([value]) => value === selected);
  methodSelect.innerHTML = [
    '<option value="">Not decided yet</option>',
    ...methods.map(([value, label]) => `<option value="${safeAttr(value)}">${safe(label)}</option>`),
    ...(selected && !selectedIsKnown
      ? [`<option value="${safeAttr(selected)}">${safe(selected.replaceAll("_", " "))}</option>`]
      : []),
  ].join("");
  methodSelect.value = selected;
}

function beginDashboardOperation(message = "Saving changes…") {
  dashboardOperationCount += 1;
  dashboardOperationLoader.querySelector("strong").textContent = message;
  dashboardOperationLoader.hidden = false;
  dashboardView.setAttribute("aria-busy", "true");
}

function endDashboardOperation() {
  dashboardOperationCount = Math.max(0, dashboardOperationCount - 1);
  if (dashboardOperationCount) return;
  dashboardOperationLoader.hidden = true;
  dashboardView.removeAttribute("aria-busy");
}

async function api(url, options = {}) {
  const { operationMessage, lockDashboard = true, ...requestOptions } = options;
  const method = String(requestOptions.method || "GET").toUpperCase();
  const blocksDashboard = lockDashboard && !dashboardView.hidden && !["GET", "HEAD"].includes(method);
  if (blocksDashboard) beginDashboardOperation(operationMessage);
  try {
    const response = await fetch(url, {
      ...requestOptions,
      headers: { "Content-Type": "application/json", ...(requestOptions.headers || {}) },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = Array.isArray(payload.detail)
        ? payload.detail.map((item) => item.msg).filter(Boolean).join(" ")
        : payload.detail;
      const error = new Error(detail || "Something went wrong.");
      error.status = response.status;
      throw error;
    }
    return payload;
  } finally {
    if (blocksDashboard) endDashboardOperation();
  }
}

async function overviewPanelApi(key, url) {
  const previous = overviewPanelControllers.get(key);
  if (previous) previous.abort();
  const controller = new AbortController();
  overviewPanelControllers.set(key, controller);
  try {
    return await api(url, { signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") return null;
    throw error;
  } finally {
    if (overviewPanelControllers.get(key) === controller) overviewPanelControllers.delete(key);
  }
}

function appendOverviewSpace(query, filters) {
  if (filters.elements.space_id.value) query.set("space_id", filters.elements.space_id.value);
  return query;
}

function showLogin(message = "") {
  if (alertPollTimer) window.clearInterval(alertPollTimer);
  alertPollTimer = null;
  alertCenter.hidden = true;
  alertBell.setAttribute("aria-expanded", "false");
  accountMenuPanel.hidden = true;
  accountMenuButton.setAttribute("aria-expanded", "false");
  dashboardView.hidden = true;
  loginView.hidden = false;
  setupForm.hidden = true;
  loginForm.hidden = false;
  const messageBox = document.querySelector("#login-message");
  messageBox.textContent = message;
  messageBox.hidden = !message;
}

function showSetup(message = "") {
  dashboardView.hidden = true;
  loginView.hidden = false;
  loginForm.hidden = true;
  setupForm.hidden = false;
  const messageBox = document.querySelector("#setup-message");
  messageBox.textContent = message;
  messageBox.hidden = !message;
}

function isOwner() {
  return currentAdminRole === "owner";
}

function applyRolePermissions() {
  document.querySelectorAll("[data-owner-only]").forEach((element) => {
    if (!isOwner()) {
      if (!element.hidden) {
        element.dataset.hiddenByRole = "true";
        element.hidden = true;
      }
      return;
    }
    if (element.dataset.hiddenByRole === "true") {
      element.hidden = false;
      delete element.dataset.hiddenByRole;
    }
  });
}

async function showDashboard(session) {
  loginView.hidden = true;
  currentAdminRole = session.role === "owner" ? "owner" : "staff";
  applyRolePermissions();
  const initialSection = showAdminSection(window.location.hash.slice(1));
  dashboardView.hidden = false;
  document.querySelector("#admin-username").textContent = session.username || "admin";
  setupOverviewFilters();
  await loadStudioSettings();
  const initialLoads = [
    loadAlerts(),
    refreshAdminSection(initialSection, { studioSettingsLoaded: true }),
  ];
  await Promise.all(initialLoads);
  startAlertPolling();
  updateDesktopAlertsButton();
}

function setActiveNavigation(sectionId) {
  const isOverviewSubsection = OVERVIEW_SUBSECTION_IDS.has(sectionId);
  const isSettingsSubsection = SETTINGS_SUBSECTION_IDS.has(sectionId);
  adminNavLinks.forEach((link) => {
    const linkSectionId = link.getAttribute("href").slice(1);
    const selected = linkSectionId === sectionId;
    link.classList.toggle("active", selected);
    if (selected) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  overviewMenuToggle.classList.toggle("parent-active", isOverviewSubsection);
  overviewMenuToggle.setAttribute("aria-expanded", String(isOverviewSubsection));
  overviewSubmenu.hidden = !isOverviewSubsection;
  settingsMenuToggle.classList.toggle("parent-active", isSettingsSubsection);
  settingsMenuToggle.setAttribute("aria-expanded", String(isSettingsSubsection));
  settingsSubmenu.hidden = !isSettingsSubsection;
}

function showAdminSection(sectionId, scrollToTop = false) {
  const allowedSections = adminSections.filter((section) => isOwner() || !section.hasAttribute("data-owner-only"));
  const activeSection = allowedSections.find((section) => section.id === sectionId) || allowedSections[0];
  if (!activeSection) return null;
  adminSections.forEach((section) => {
    section.hidden = section !== activeSection;
  });
  setActiveNavigation(activeSection.id);
  if (scrollToTop) window.scrollTo({ top: 0, behavior: "auto" });
  return activeSection.id;
}

function refreshAdminSection(sectionId, { studioSettingsLoaded = false } = {}) {
  if (sectionId === "funds") return loadFundsOverview();
  if (sectionId === "overview-bookings") return loadBookingsOverview();
  if (sectionId === "customers") return loadCustomersOverview();
  if (sectionId === "unavailability") return loadUnavailabilityOverview();
  if (sectionId === "bookings") return loadBookings();
  if (sectionId === "availability") return loadAvailability();
  if (sectionId === "staff-access") return isOwner() ? loadStaffUsers() : Promise.resolve();
  if (sectionId === "studio-catalogue") {
    return studioSettingsLoaded ? Promise.resolve() : loadStudioSettings();
  }
  if (sectionId === "announcement-bar-settings") {
    return isOwner() ? loadAnnouncementSettings() : Promise.resolve();
  }
  return Promise.resolve();
}

function navigateToAdminSection(sectionId) {
  if (dashboardOperationCount) return Promise.resolve();
  const nextHash = `#${sectionId}`;
  if (window.location.hash !== nextHash) window.history.pushState(null, "", nextHash);
  const activeSection = showAdminSection(sectionId, true);
  return activeSection ? refreshAdminSection(activeSection) : Promise.resolve();
}

adminNavLinks.forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    navigateToAdminSection(link.getAttribute("href").slice(1));
  });
});
function toggleSectionSubmenu(toggle, submenu) {
  const expanded = toggle.getAttribute("aria-expanded") === "true";
  toggle.setAttribute("aria-expanded", String(!expanded));
  submenu.hidden = expanded;
}

overviewMenuToggle.addEventListener("click", () => toggleSectionSubmenu(overviewMenuToggle, overviewSubmenu));
settingsMenuToggle.addEventListener("click", () => toggleSectionSubmenu(settingsMenuToggle, settingsSubmenu));
dashboardHomeLink.addEventListener("click", (event) => {
  event.preventDefault();
  navigateToAdminSection("funds");
});
window.addEventListener("popstate", () => {
  if (dashboardOperationCount) {
    const currentSection = adminSections.find((section) => !section.hidden)?.id || "funds";
    window.history.replaceState(null, "", `#${currentSection}`);
    return;
  }
  const activeSection = showAdminSection(window.location.hash.slice(1), true);
  if (activeSection) refreshAdminSection(activeSection);
});
fundsOverviewFilters.addEventListener("submit", (event) => {
  event.preventDefault();
});
fundsOverviewFilters.elements.space_id.addEventListener("change", () => loadFundsOverview());
fundsOverviewFilters.elements.month.addEventListener("change", () => loadFundsMonthOverview());
fundsOverviewFilters.elements.year.addEventListener("change", () => loadFundsYearOverview());
fundsOverviewFilters.elements.cashflow_year.addEventListener("change", () => loadFundsCashflowOverview());
bookingsOverviewFilters.addEventListener("submit", (event) => {
  event.preventDefault();
});
bookingsOverviewFilters.elements.space_id.addEventListener("change", () => loadBookingsOverview());
bookingsUpcomingFrom.addEventListener("change", () => loadBookingsUpcomingOverview());
bookingsUpcomingTo.addEventListener("change", () => loadBookingsUpcomingOverview());
bookingsUtilisationMonth.addEventListener("change", () => loadBookingsUtilisationOverview());
bookingsUtilisationYear.addEventListener("change", () => loadBookingsYearUtilisationOverview());
bookingsPurposeMonth.addEventListener("change", () => loadBookingsPurposeMonthOverview());
bookingsPurposeYear.addEventListener("change", () => loadBookingsPurposeYearOverview());
bookingsDemandMonth.addEventListener("change", () => loadBookingsDemandOverview());
bookingsConversionMonth.addEventListener("change", () => loadBookingsConversionOverview());
bookingsCapacityMonth.addEventListener("change", () => loadBookingsCapacityOverview());
customersOverviewFilters.addEventListener("submit", (event) => {
  event.preventDefault();
});
customersOverviewFilters.elements.space_id.addEventListener("change", () => loadCustomersOverview());
customersMonth.addEventListener("change", () => loadCustomersMonthOverview());
unavailabilityOverviewFilters.addEventListener("submit", (event) => {
  event.preventDefault();
});
unavailabilityOverviewFilters.elements.space_id.addEventListener("change", () => loadUnavailabilityOverview());
unavailabilityOverviewFilters.elements.month.addEventListener("change", () => loadUnavailabilityMonthOverview());
unavailabilityOverviewFilters.elements.year.addEventListener("change", () => loadUnavailabilityYearOverview());
unavailabilityOverviewFilters.elements.trend_year.addEventListener("change", () => loadUnavailabilityTrendOverview());
unavailabilityOverviewFilters.elements.studio_month.addEventListener("change", () => loadUnavailabilityStudioOverview());
unavailabilityOverviewFilters.elements.date_from.addEventListener("change", () => loadUpcomingBlocksOverview());
unavailabilityOverviewFilters.elements.date_to.addEventListener("change", () => loadUpcomingBlocksOverview());
unavailabilityOverviewFilters.elements.collaboration_period.addEventListener("change", () => {
  syncCollaborationPeriodFilters();
  loadCollaborationUsageOverview();
});
unavailabilityOverviewFilters.elements.collaboration_month.addEventListener("change", () => loadCollaborationUsageOverview());
unavailabilityOverviewFilters.elements.collaboration_year.addEventListener("change", () => loadCollaborationUsageOverview());

function setupOverviewFilters() {
  const currentMonth = localDate().slice(0, 7);
  fundsOverviewFilters.elements.month.value = currentMonth;
  fundsOverviewFilters.elements.year.value = currentMonth.slice(0, 4);
  fundsOverviewFilters.elements.cashflow_year.value = currentMonth.slice(0, 4);
  const currentWeek = currentWeekRange();
  bookingsUpcomingFrom.value = currentWeek.from;
  bookingsUpcomingTo.value = currentWeek.to;
  bookingsUtilisationMonth.value = currentMonth;
  bookingsUtilisationYear.value = currentMonth.slice(0, 4);
  bookingsPurposeMonth.value = currentMonth;
  bookingsPurposeYear.value = currentMonth.slice(0, 4);
  bookingsDemandMonth.value = currentMonth;
  bookingsConversionMonth.value = currentMonth;
  bookingsCapacityMonth.value = currentMonth;
  customersMonth.value = currentMonth;
  unavailabilityOverviewFilters.elements.month.value = currentMonth;
  unavailabilityOverviewFilters.elements.year.value = currentMonth.slice(0, 4);
  unavailabilityOverviewFilters.elements.trend_year.value = currentMonth.slice(0, 4);
  unavailabilityOverviewFilters.elements.studio_month.value = currentMonth;
  unavailabilityOverviewFilters.elements.collaboration_period.value = "month";
  unavailabilityOverviewFilters.elements.collaboration_month.value = currentMonth;
  unavailabilityOverviewFilters.elements.collaboration_year.value = currentMonth.slice(0, 4);
  syncCollaborationPeriodFilters();
  unavailabilityOverviewFilters.elements.date_from.value = currentWeek.from;
  unavailabilityOverviewFilters.elements.date_to.value = currentWeek.to;
}

function monthLabel(value) {
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" })
    .format(new Date(`${value}-01T12:00:00`));
}

function hoursLabel(value) {
  const hours = Number(value || 0);
  return `${hours.toLocaleString("en-IN", { maximumFractionDigits: 1 })} hour${hours === 1 ? "" : "s"}`;
}

function showOverviewError(selector, error) {
  const message = document.querySelector(selector);
  message.textContent = error.message;
  message.hidden = false;
  if (error.status === 401) handleDashboardError(error);
}

async function loadFundsMonthOverview() {
  const chart = document.querySelector("#funds-month-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading collections...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    month: fundsOverviewFilters.elements.month.value,
  }), fundsOverviewFilters);
  try {
    const overview = await overviewPanelApi("funds-month", `/api/admin/overview/funds/month?${query}`);
    if (!overview) return;
    document.querySelector("#funds-month-title").textContent = monthLabel(overview.month);
    renderFundsMonthChart({
      month_estimated_amount: overview.estimated_amount,
      month_collected_amount: overview.collected_amount,
      month_pending_amount: overview.pending_amount,
    });
  } catch (error) {
    showOverviewError("#funds-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Collections could not be loaded.</p>';
  }
}

async function loadFundsYearOverview() {
  const chart = document.querySelector("#funds-year-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading collections...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    year: fundsOverviewFilters.elements.year.value,
  }), fundsOverviewFilters);
  try {
    const overview = await overviewPanelApi("funds-year", `/api/admin/overview/funds/year?${query}`);
    if (!overview) return;
    document.querySelector("#funds-year-title").textContent = String(overview.year);
    renderFundsYearChart(overview.collections);
  } catch (error) {
    showOverviewError("#funds-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Collections could not be loaded.</p>';
  }
}

async function loadFundsCashflowOverview() {
  const chart = document.querySelector("#funds-cashflow-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading cashflow...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    year: fundsOverviewFilters.elements.cashflow_year.value,
  }), fundsOverviewFilters);
  try {
    const overview = await overviewPanelApi("funds-cashflow", `/api/admin/overview/funds/cashflow?${query}`);
    if (!overview) return;
    document.querySelector("#funds-cashflow-title").textContent = String(overview.year);
    renderFundsCashflowChart(overview.cashflow);
  } catch (error) {
    showOverviewError("#funds-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Cashflow could not be loaded.</p>';
  }
}

async function loadFundsOverview() {
  const requestToken = ++fundsRequestToken;
  if (fundsRequestController) fundsRequestController.abort();
  fundsRequestController = new AbortController();
  const panelLoads = Promise.all([
    loadFundsMonthOverview(),
    loadFundsYearOverview(),
    loadFundsCashflowOverview(),
  ]);
  const message = document.querySelector("#funds-overview-message");
  message.hidden = true;
  fundsOverviewFilters.setAttribute("aria-busy", "true");
  document.querySelector("#funds-estimated").textContent = "…";
  document.querySelector("#funds-collected").textContent = "…";
  document.querySelector("#funds-outstanding").textContent = "…";
  document.querySelector("#funds-month-chart").innerHTML = '<p class="analytics-empty">Loading collections…</p>';
  document.querySelector("#funds-year-chart").innerHTML = '<p class="analytics-empty">Loading collections…</p>';
  document.querySelector("#funds-cashflow-chart").innerHTML = '<p class="analytics-empty">Loading cashflow...</p>';
  document.querySelector("#funds-ageing-cards").innerHTML = '<p class="analytics-empty">Loading payment ageing...</p>';
  document.querySelector("#funds-outstanding-body").innerHTML = '<tr><td colspan="8" class="empty">Loading outstanding bookings...</td></tr>';
  document.querySelector("#funds-outstanding-count").textContent = "Loading bookings...";
  const query = new URLSearchParams({
    month: fundsOverviewFilters.elements.month.value,
    year: fundsOverviewFilters.elements.year.value,
  });
  if (fundsOverviewFilters.elements.space_id.value) {
    query.set("space_id", fundsOverviewFilters.elements.space_id.value);
  }
  try {
    const overview = await api(`/api/admin/overview/funds?${query}`, { signal: fundsRequestController.signal });
    if (requestToken !== fundsRequestToken) return;
    document.querySelector("#funds-estimated").textContent = currency.format(overview.summary_estimated_amount);
    document.querySelector("#funds-collected").textContent = currency.format(overview.summary_collected_amount);
    document.querySelector("#funds-outstanding").textContent = currency.format(overview.summary_pending_amount);
    renderPaymentAgeing(overview.outstanding_ageing);
    renderOutstandingBookings(overview.outstanding_bookings);
  } catch (error) {
    if (error.name === "AbortError") return;
    showOverviewError("#funds-overview-message", error);
    document.querySelector("#funds-ageing-cards").innerHTML = '<p class="analytics-empty">Payment ageing could not be loaded.</p>';
    document.querySelector("#funds-outstanding-body").innerHTML = '<tr><td colspan="8" class="empty">Outstanding bookings could not be loaded.</td></tr>';
    document.querySelector("#funds-outstanding-count").textContent = "Unavailable";
  } finally {
    if (requestToken === fundsRequestToken) fundsOverviewFilters.setAttribute("aria-busy", "false");
    await panelLoads;
  }
}

function percentage(value, total) {
  if (!total) return 0;
  return Math.round((Number(value || 0) / total) * 1000) / 10;
}

function renderFundsMonthChart(overview) {
  const chart = document.querySelector("#funds-month-chart");
  const estimated = Number(overview.month_estimated_amount || 0);
  const collected = Number(overview.month_collected_amount || 0);
  const pending = Number(overview.month_pending_amount || 0);
  if (!estimated && !collected && !pending) {
    chart.innerHTML = '<p class="analytics-empty">No confirmed bookings for this month.</p>';
    return;
  }
  const total = collected + pending;
  const collectedPercent = percentage(collected, total);
  const pendingPercent = percentage(pending, total);
  const accessibleLabel = `Collected ${currency.format(collected)}, ${collectedPercent}%. Pending ${currency.format(pending)}, ${pendingPercent}%.`;
  chart.innerHTML = `<div class="funds-donut-layout">
    <div class="funds-donut" style="--collected-angle:${Math.max(0, Math.min(360, collectedPercent * 3.6))}deg" role="img" aria-label="${safeAttr(accessibleLabel)}" title="${safeAttr(accessibleLabel)}">
      <div><small>ESTIMATED</small><strong>${safe(currency.format(estimated))}</strong></div>
    </div>
    <ul class="funds-chart-legend" aria-label="Monthly collection breakdown">
      <li><i class="collected"></i><span><b>Collected</b><small>${safe(currency.format(collected))} · ${collectedPercent}%</small></span></li>
      <li><i class="pending"></i><span><b>Pending</b><small>${safe(currency.format(pending))} · ${pendingPercent}%</small></span></li>
    </ul>
  </div>`;
}

function renderFundsYearChart(items) {
  const chart = document.querySelector("#funds-year-chart");
  const maximum = Math.max(
    ...items.map((item) => Number(item.collected_amount || 0) + Number(item.pending_amount || 0)),
    0,
  );
  if (!maximum && !items.some((item) => Number(item.estimated_amount || 0) || Number(item.pending_amount || 0))) {
    chart.innerHTML = '<p class="analytics-empty">No confirmed bookings for this year.</p>';
    return;
  }
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  chart.innerHTML = `<div class="funds-year-scroll"><div class="funds-year-bars">${items.map((item) => {
    const collected = Number(item.collected_amount || 0);
    const pending = Number(item.pending_amount || 0);
    const collectedHeight = maximum ? Math.max(0, collected / maximum * 100) : 0;
    const pendingHeight = maximum ? Math.max(0, pending / maximum * 100) : 0;
    const details = `${monthNames[item.month - 1]}: Estimated ${currency.format(item.estimated_amount)}; Collected ${currency.format(collected)}; Pending ${currency.format(item.pending_amount)}`;
    return `<article class="funds-year-column" role="img" aria-label="${safeAttr(details)}" title="${safeAttr(details)}">
      <small>${safe(currency.format(collected + pending))}</small>
      <div class="funds-year-track">
        <i class="pending" style="height:${pendingHeight}%;bottom:${collectedHeight}%"></i>
        <i class="collected" style="height:${collectedHeight}%"></i>
      </div>
      <b>${monthNames[item.month - 1]}</b>
    </article>`;
  }).join("")}</div></div><div class="funds-year-key" aria-label="Year-wise chart legend">
    <span><i class="collected"></i>Collected</span>
    <span><i class="pending"></i>Pending</span>
  </div>`;
}

function renderFundsCashflowChart(items) {
  const chart = document.querySelector("#funds-cashflow-chart");
  const maximum = Math.max(
    ...items.map((item) => Math.max(Number(item.received_amount || 0), Number(item.refunded_amount || 0))),
    0,
  );
  if (!maximum) {
    chart.innerHTML = '<p class="analytics-empty">No payment or refund transactions for this year.</p>';
    return;
  }
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  chart.innerHTML = `<div class="cashflow-scroll"><div class="cashflow-bars">${items.map((item) => {
    const received = Number(item.received_amount || 0);
    const refunded = Number(item.refunded_amount || 0);
    const receivedHeight = received / maximum * 100;
    const refundedHeight = refunded / maximum * 100;
    const details = `${monthNames[item.month - 1]}: Received ${currency.format(received)}; Refunded ${currency.format(refunded)}; Net ${currency.format(item.net_amount)}`;
    return `<article class="cashflow-column" role="img" aria-label="${safeAttr(details)}" title="${safeAttr(details)}">
      <small>${safe(currency.format(item.net_amount))}</small>
      <div class="cashflow-track"><i class="received" style="height:${receivedHeight}%"></i><i class="refunded" style="height:${refundedHeight}%"></i></div>
      <b>${monthNames[item.month - 1]}</b>
    </article>`;
  }).join("")}</div></div><div class="cashflow-key" aria-label="Cashflow chart legend">
    <span><i class="received"></i>Payments received</span><span><i class="refunded"></i>Refunds</span>
  </div>`;
}

function renderPaymentAgeing(items) {
  const cards = document.querySelector("#funds-ageing-cards");
  cards.innerHTML = items.map((item) => `<article class="payment-ageing-card ageing-${safeAttr(item.key)}">
    <p>${safe(item.label)}</p>
    <strong>${safe(currency.format(item.amount))}</strong>
    <small>${item.booking_count} booking${item.booking_count === 1 ? "" : "s"}</small>
  </article>`).join("");
}

function renderOutstandingBookings(items) {
  const body = document.querySelector("#funds-outstanding-body");
  document.querySelector("#funds-outstanding-count").textContent =
    `${items.length} booking${items.length === 1 ? "" : "s"} with balance due`;
  body.innerHTML = items.length
    ? items.map((item) => {
      const schedule = item.booking_date
        ? `${formatDate(item.booking_date)} · ${displayTime(item.start_time)} to ${displayTime(item.end_time)}`
        : "Schedule unavailable";
      return `<tr>
      <td><b>${safe(item.reference)}</b><small>${safe(schedule)}</small></td>
      <td><b>${safe(item.customer_name)}</b><small>${safe(item.phone_number)}</small></td>
      <td>${safe(item.space_name)}</td>
      <td>${safe(currency.format(item.total_amount))}</td>
      <td>${safe(currency.format(item.amount_paid))}</td>
      <td><b>${safe(currency.format(item.balance_due))}</b></td>
      <td>${item.days_overdue ? `${item.days_overdue} day${item.days_overdue === 1 ? "" : "s"} overdue` : "Not yet due"}</td>
      <td><span class="status status-${safeAttr(item.payment_status)}">${safe(readableLabel(item.payment_status))}</span></td>
    </tr>`;
    }).join("")
    : '<tr><td colspan="8" class="empty">No confirmed bookings have an outstanding balance.</td></tr>';
}

function renderUtilizationChart(selector, items) {
  const chart = document.querySelector(selector);
  if (!items.length) {
    chart.innerHTML = '<p class="analytics-empty">No studios are configured.</p>';
    return;
  }
  chart.innerHTML = items.map((item) => {
    const percent = Math.max(0, Math.min(100, Number(item.utilization_percent || 0)));
    return `<article class="analytics-bar">
      <div><b>${safe(item.space_name)}</b><span>${safe(`${item.utilization_percent}% · ${hoursLabel(item.booked_hours)} booked`)}</span></div>
      <div class="analytics-bar-track" role="img" aria-label="${safeAttr(`${item.space_name} utilization ${item.utilization_percent}%`)}"><i style="width:${percent}%"></i></div>
      <small>${safe(`${hoursLabel(item.booked_hours)} of ${hoursLabel(item.available_hours)}`)}</small>
    </article>`;
  }).join("");
}

function renderPurposeUtilization(selector, items, emptyMessage) {
  const chart = document.querySelector(selector);
  if (!items.length) {
    chart.innerHTML = `<p class="analytics-empty">${safe(emptyMessage)}</p>`;
    return;
  }
  chart.innerHTML = items.map((item) => {
    const percent = Math.max(0, Math.min(100, Number(item.utilization_percent || 0)));
    const bookingLabel = `${item.booking_count} booking${item.booking_count === 1 ? "" : "s"}`;
    return `<article class="analytics-bar purpose-utilisation-bar">
      <div><b>${safe(item.purpose)}</b><span>${safe(`${item.utilization_percent}% · ${hoursLabel(item.booked_hours)}`)}</span></div>
      <div class="analytics-bar-track" role="img" aria-label="${safeAttr(`${item.purpose}: ${item.utilization_percent}% of booked hours`)}"><i style="width:${percent}%"></i></div>
      <small>${safe(bookingLabel)}</small>
    </article>`;
  }).join("");
}

function renderUpcomingBookings(items) {
  const body = document.querySelector("#upcoming-bookings-body");
  body.innerHTML = items.length
    ? items.map((item) => `<tr>
      <td><b>${safe(item.reference)}</b></td>
      <td>${safe(item.space_name)}</td>
      <td>${safe(formatDate(item.booking_date))}<small>${safe(displayTime(item.start_time))} to ${safe(displayTime(item.end_time))}</small></td>
      <td><b>${safe(item.customer_name)}</b><small>${safe(item.phone_number)}</small></td>
      <td>${safe(item.purpose || "Not specified")}</td>
    </tr>`).join("")
    : '<tr><td colspan="5" class="empty">No upcoming confirmed bookings in this date range.</td></tr>';
}

function renderExpiredBookings(items) {
  const body = document.querySelector("#expired-bookings-body");
  document.querySelector("#expired-bookings-count").textContent =
    `${items.length} expired booking${items.length === 1 ? "" : "s"} shown`;
  body.innerHTML = items.length
    ? items.map((item) => `<tr>
      <td><b>${safe(item.reference)}</b></td>
      <td>${safe(item.space_name)}</td>
      <td>${safe(formatDate(item.booking_date))}<small>${safe(displayTime(item.start_time))} to ${safe(displayTime(item.end_time))}</small></td>
      <td><b>${safe(item.customer_name)}</b><small>${safe(item.phone_number)}</small></td>
      <td>${safe(item.purpose || "Not specified")}</td>
      <td><span class="status status-${safeAttr(item.payment_status)}">${safe(readableLabel(item.payment_status))}</span></td>
      <td>${expiredReminderAction(item)}</td>
    </tr>`).join("")
    : '<tr><td colspan="7" class="empty">No expired booking holds for this studio selection.</td></tr>';
}

function expiredReminderAction(item) {
  if (item.reminder_eligible && isOwner()) {
    return `<button type="button" class="manage-booking" data-expiration-reminder="${item.id}" data-reminder-reference="${safeAttr(item.reference)}">Remind Customer</button>`;
  }
  const labels = {
    rebooked: item.rebooked_reference ? `Rebooked as ${item.rebooked_reference}` : "Customer Rebooked",
    session_elapsed: "Session Date Elapsed",
    missing_email: "Email Unavailable",
    reminder_sent: "Reminder Sent",
    eligible: "Owner Access Required",
  };
  const label = labels[item.reminder_status] || "Unavailable";
  return `<button type="button" class="manage-booking" disabled title="${safeAttr(label)}">${safe(label)}</button>`;
}

function renderActionCentre(items) {
  const body = document.querySelector("#action-centre-body");
  document.querySelector("#action-centre-count").textContent =
    `${items.length} item${items.length === 1 ? "" : "s"} need attention`;
  body.innerHTML = items.length
    ? items.map((item) => `<tr>
      <td><span class="action-priority action-priority-${safeAttr(item.priority)}">${safe(item.title)}</span><small>${safe(item.message)}</small></td>
      <td><b>${safe(item.reference)}</b><small>${safe(item.space_name)}</small></td>
      <td><b>${safe(item.customer_name)}</b><small>${safe(item.phone_number)}</small></td>
      <td>${safe(formatDate(item.booking_date))}<small>${safe(displayTime(item.start_time))} to ${safe(displayTime(item.end_time))}</small></td>
      <td>${item.balance_due ? safe(currency.format(item.balance_due)) : "-"}</td>
      <td><button type="button" class="manage-booking" data-action-booking-id="${item.booking_id}" data-action-space="${safeAttr(item.space_id)}" data-action-date="${safeAttr(item.booking_date)}">${isOwner() ? "Manage" : "View"}</button></td>
    </tr>`).join("")
    : '<tr><td colspan="6" class="empty">Everything is up to date. No operational action is required.</td></tr>';
}

function renderBookingDemand(overview) {
  const target = document.querySelector("#booking-demand");
  if (!overview.popular_slots.length) {
    target.innerHTML = '<p class="analytics-empty">No confirmed bookings are available for this month.</p>';
    return;
  }
  const maxWeekdayHours = Math.max(...overview.weekdays.map((item) => Number(item.booked_hours || 0)), 1);
  const maxBandHours = Math.max(...overview.time_bands.map((item) => Number(item.booked_hours || 0)), 1);
  const demandRows = (items, maxHours, label) => items.map((item) => {
    const width = percentage(Number(item.booked_hours || 0), maxHours);
    const bookings = `${item.booking_count} booking${item.booking_count === 1 ? "" : "s"}`;
    const details = `${item[label]}: ${hoursLabel(item.booked_hours)}, ${bookings}`;
    return `<article class="demand-row">
      <div><b>${safe(item[label])}</b><span>${safe(hoursLabel(item.booked_hours))} · ${safe(bookings)}</span></div>
      <div class="demand-track" role="img" aria-label="${safeAttr(details)}"><i style="width:${width}%"></i></div>
    </article>`;
  }).join("");
  target.innerHTML = `<div class="booking-demand-grid">
    <section class="demand-card">
      <header><p>BUSIEST DAYS</p><small>Ranked by booked hours</small></header>
      <div class="demand-bars">${demandRows(overview.weekdays, maxWeekdayHours, "weekday_name")}</div>
    </section>
    <section class="demand-card demand-time-bands">
      <header><p>BUSIEST TIME OF DAY</p><small>Booked time split into three simple bands</small></header>
      <div class="demand-bars">${overview.time_bands.map((item) => {
        const width = percentage(Number(item.booked_hours || 0), maxBandHours);
        const bookings = `${item.booking_count} booking${item.booking_count === 1 ? "" : "s"}`;
        const details = `${item.label}, ${item.time_range}: ${hoursLabel(item.booked_hours)}, ${bookings}`;
        return `<article class="demand-row">
          <div><b>${safe(item.label)}<small>${safe(item.time_range)}</small></b><span>${safe(hoursLabel(item.booked_hours))} · ${safe(bookings)}</span></div>
          <div class="demand-track" role="img" aria-label="${safeAttr(details)}"><i style="width:${width}%"></i></div>
        </article>`;
      }).join("")}</div>
    </section>
    <section class="demand-card popular-slots-card">
      <header><p>TOP START TIMES</p><small>Most frequently chosen weekday and start time</small></header>
      <ol class="popular-slots">${overview.popular_slots.map((item, index) => `<li>
        <span>${index + 1}</span><div><b>${safe(item.weekday_name)}</b><small>${safe(displayTime(item.start_time))}</small></div><strong>${item.booking_count}<small>booking${item.booking_count === 1 ? "" : "s"}</small></strong>
      </li>`).join("")}</ol>
    </section>
  </div>`;
}

async function loadBookingsUpcomingOverview() {
  const body = document.querySelector("#upcoming-bookings-body");
  const dateFrom = bookingsUpcomingFrom.value;
  const dateTo = bookingsUpcomingTo.value;
  if (!dateFrom || !dateTo || dateFrom > dateTo) return;
  body.innerHTML = '<tr><td colspan="5" class="empty">Loading upcoming bookings...</td></tr>';
  const query = appendOverviewSpace(new URLSearchParams({
    date_from: dateFrom,
    date_to: dateTo,
  }), bookingsOverviewFilters);
  try {
    const overview = await overviewPanelApi("bookings-upcoming", `/api/admin/overview/bookings/upcoming?${query}`);
    if (!overview) return;
    renderUpcomingBookings(overview.bookings);
  } catch (error) {
    showOverviewError("#bookings-overview-message", error);
    body.innerHTML = '<tr><td colspan="5" class="empty">Upcoming bookings could not be loaded.</td></tr>';
  }
}

async function loadBookingsUtilisationOverview() {
  const chart = document.querySelector("#studio-utilisation-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading utilisation...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    month: bookingsUtilisationMonth.value,
  }), bookingsOverviewFilters);
  try {
    const overview = await overviewPanelApi("bookings-utilisation", `/api/admin/overview/bookings/utilization?${query}`);
    if (!overview) return;
    document.querySelector("#utilisation-chart-title").textContent = monthLabel(overview.month);
    renderUtilizationChart("#studio-utilisation-chart", overview.studios);
  } catch (error) {
    showOverviewError("#bookings-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Utilisation could not be loaded.</p>';
  }
}

async function loadBookingsYearUtilisationOverview() {
  const chart = document.querySelector("#year-studio-utilisation-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading utilisation...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    year: bookingsUtilisationYear.value,
  }), bookingsOverviewFilters);
  try {
    const overview = await overviewPanelApi("bookings-year-utilisation", `/api/admin/overview/bookings/utilization/year?${query}`);
    if (!overview) return;
    document.querySelector("#year-utilisation-chart-title").textContent = String(overview.year);
    renderUtilizationChart("#year-studio-utilisation-chart", overview.studios);
  } catch (error) {
    showOverviewError("#bookings-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Year-wise utilisation could not be loaded.</p>';
  }
}

async function loadBookingsPurposeMonthOverview() {
  const chart = document.querySelector("#purpose-month-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading purposes...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    month: bookingsPurposeMonth.value,
  }), bookingsOverviewFilters);
  try {
    const overview = await overviewPanelApi("bookings-purpose-month", `/api/admin/overview/bookings/purposes/month?${query}`);
    if (!overview) return;
    document.querySelector("#purpose-month-chart-title").textContent = monthLabel(overview.month);
    renderPurposeUtilization("#purpose-month-chart", overview.purposes, "No confirmed bookings for this month.");
  } catch (error) {
    showOverviewError("#bookings-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Purpose data could not be loaded.</p>';
  }
}

async function loadBookingsPurposeYearOverview() {
  const chart = document.querySelector("#purpose-year-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading purposes...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    year: bookingsPurposeYear.value,
  }), bookingsOverviewFilters);
  try {
    const overview = await overviewPanelApi("bookings-purpose-year", `/api/admin/overview/bookings/purposes/year?${query}`);
    if (!overview) return;
    document.querySelector("#purpose-year-chart-title").textContent = String(overview.year);
    renderPurposeUtilization("#purpose-year-chart", overview.purposes, "No confirmed bookings for this year.");
  } catch (error) {
    showOverviewError("#bookings-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Purpose data could not be loaded.</p>';
  }
}

async function loadBookingsDemandOverview() {
  const chart = document.querySelector("#booking-demand");
  chart.innerHTML = '<p class="analytics-empty">Loading booking demand...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    month: bookingsDemandMonth.value,
  }), bookingsOverviewFilters);
  try {
    const overview = await overviewPanelApi("bookings-demand", `/api/admin/overview/bookings/demand?${query}`);
    if (!overview) return;
    document.querySelector("#booking-demand-title").textContent = monthLabel(overview.month);
    renderBookingDemand(overview);
  } catch (error) {
    showOverviewError("#bookings-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Booking demand could not be loaded.</p>';
  }
}

function renderBookingConversion(overview) {
  const chart = document.querySelector("#booking-conversion-chart");
  const total = Number(overview.total_requests || 0);
  const items = [
    ["Requests created", total, "requests"],
    ["Confirmed", Number(overview.confirmed || 0), "confirmed"],
    ["Payment pending", Number(overview.payment_pending || 0), "pending"],
    ["Expired", Number(overview.expired || 0), "expired"],
    ["Cancelled", Number(overview.cancelled || 0), "cancelled"],
  ];
  if (!total) {
    chart.innerHTML = '<p class="analytics-empty">No scheduled booking requests were created this month.</p>';
    return;
  }
  chart.innerHTML = `<div class="conversion-summary"><strong>${overview.conversion_percent}%</strong><span>request-to-confirmed conversion</span></div>
    <div class="conversion-funnel">${items.map(([label, count, kind]) => {
      const width = percentage(count, total);
      return `<article class="conversion-row conversion-${kind}">
        <div><b>${safe(label)}</b><span>${count} · ${width}%</span></div>
        <div class="conversion-track" role="img" aria-label="${safeAttr(`${label}: ${count} of ${total}, ${width}%`)}"><i style="width:${width}%"></i></div>
      </article>`;
    }).join("")}</div>`;
}

async function loadBookingsConversionOverview() {
  const chart = document.querySelector("#booking-conversion-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading booking conversion...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    month: bookingsConversionMonth.value,
  }), bookingsOverviewFilters);
  try {
    const overview = await overviewPanelApi("bookings-conversion", `/api/admin/overview/bookings/conversion?${query}`);
    if (!overview) return;
    document.querySelector("#booking-conversion-title").textContent = monthLabel(overview.month);
    renderBookingConversion(overview);
  } catch (error) {
    showOverviewError("#bookings-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Booking conversion could not be loaded.</p>';
  }
}

function renderStudioCapacity(items) {
  const chart = document.querySelector("#studio-capacity-chart");
  if (!items.length) {
    chart.innerHTML = '<p class="analytics-empty">No studio capacity data is available.</p>';
    return;
  }
  chart.innerHTML = `<div class="capacity-key"><span><i class="booked"></i>Booked</span><span><i class="blocked"></i>Blocked</span><span><i class="idle"></i>Idle</span></div>
    <div class="capacity-list">${items.map((item) => {
      const details = `${item.space_name}: ${hoursLabel(item.booked_hours)} booked, ${hoursLabel(item.blocked_hours)} blocked, ${hoursLabel(item.idle_hours)} idle`;
      return `<article class="capacity-row">
        <div><b>${safe(item.space_name)}</b><span>${safe(hoursLabel(item.operating_hours))} operating capacity</span></div>
        <div class="capacity-track" role="img" aria-label="${safeAttr(details)}" title="${safeAttr(details)}"><i class="booked" style="width:${item.booked_percent}%"></i><i class="blocked" style="width:${item.blocked_percent}%"></i><i class="idle" style="width:${item.idle_percent}%"></i></div>
        <small>${safe(hoursLabel(item.booked_hours))} booked · ${safe(hoursLabel(item.blocked_hours))} blocked · ${safe(hoursLabel(item.idle_hours))} idle</small>
      </article>`;
    }).join("")}</div>`;
}

async function loadBookingsCapacityOverview() {
  const chart = document.querySelector("#studio-capacity-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading studio capacity...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    month: bookingsCapacityMonth.value,
  }), bookingsOverviewFilters);
  try {
    const overview = await overviewPanelApi("bookings-capacity", `/api/admin/overview/bookings/capacity?${query}`);
    if (!overview) return;
    document.querySelector("#studio-capacity-title").textContent = monthLabel(overview.month);
    renderStudioCapacity(overview.studios);
  } catch (error) {
    showOverviewError("#bookings-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Studio capacity could not be loaded.</p>';
  }
}

async function loadBookingsOverview() {
  const requestToken = ++bookingsOverviewRequestToken;
  if (bookingsOverviewRequestController) bookingsOverviewRequestController.abort();
  bookingsOverviewRequestController = new AbortController();
  const panelLoads = Promise.all([
    loadBookingsUpcomingOverview(),
    loadBookingsUtilisationOverview(),
    loadBookingsYearUtilisationOverview(),
    loadBookingsPurposeMonthOverview(),
    loadBookingsPurposeYearOverview(),
    loadBookingsDemandOverview(),
    loadBookingsConversionOverview(),
    loadBookingsCapacityOverview(),
  ]);
  const message = document.querySelector("#bookings-overview-message");
  message.hidden = true;
  bookingsOverviewFilters.setAttribute("aria-busy", "true");
  document.querySelector("#bookings-summary-total").textContent = "...";
  document.querySelector("#bookings-summary-confirmed").textContent = "...";
  document.querySelector("#bookings-summary-cancelled").textContent = "...";
  document.querySelector("#bookings-summary-expired").textContent = "...";
  document.querySelector("#expired-bookings-count").textContent = "Loading expired bookings...";
  document.querySelector("#expired-bookings-body").innerHTML = '<tr><td colspan="7" class="empty">Loading expired bookings...</td></tr>';
  document.querySelector("#action-centre-count").textContent = "Loading actions...";
  document.querySelector("#action-centre-body").innerHTML = '<tr><td colspan="6" class="empty">Loading action centre...</td></tr>';
  document.querySelector("#booking-demand").innerHTML = '<p class="analytics-empty">Loading booking demand...</p>';
  document.querySelector("#studio-utilisation-chart").innerHTML = '<p class="analytics-empty">Loading utilisation…</p>';
  const query = new URLSearchParams({ month: bookingsUtilisationMonth.value });
  if (bookingsOverviewFilters.elements.space_id.value) {
    query.set("space_id", bookingsOverviewFilters.elements.space_id.value);
  }
  try {
    const overview = await api(`/api/admin/overview/bookings?${query}`, { signal: bookingsOverviewRequestController.signal });
    if (requestToken !== bookingsOverviewRequestToken) return;
    document.querySelector("#bookings-summary-total").textContent = overview.summary_total_bookings;
    document.querySelector("#bookings-summary-confirmed").textContent = overview.summary_confirmed_bookings;
    document.querySelector("#bookings-summary-cancelled").textContent = overview.summary_cancelled_bookings;
    document.querySelector("#bookings-summary-expired").textContent = overview.summary_expired_bookings;
    renderExpiredBookings(overview.expired_bookings);
    renderActionCentre(overview.action_items);
  } catch (error) {
    if (error.name === "AbortError") return;
    showOverviewError("#bookings-overview-message", error);
    document.querySelector("#action-centre-body").innerHTML = '<tr><td colspan="6" class="empty">Action centre could not be loaded.</td></tr>';
    document.querySelector("#action-centre-count").textContent = "Unavailable";
    document.querySelector("#expired-bookings-body").innerHTML = '<tr><td colspan="7" class="empty">Expired bookings could not be loaded.</td></tr>';
    document.querySelector("#expired-bookings-count").textContent = "Unavailable";
  } finally {
    if (requestToken === bookingsOverviewRequestToken) bookingsOverviewFilters.setAttribute("aria-busy", "false");
    await panelLoads;
  }
}

function customerIdentityCell(item) {
  const contact = item.phone_number || item.customer_email || "Contact unavailable";
  return `<b>${safe(item.customer_name)}</b><small>${safe(contact)}</small>`;
}

function customerRankingRows(items) {
  return items.length
    ? items.map((item) => `<tr>
      <td>${customerIdentityCell(item)}</td>
      <td>${item.booking_count}</td>
      <td>${safe(hoursLabel(item.booked_hours))}</td>
      <td>${safe(currency.format(item.booking_amount))}</td>
    </tr>`).join("")
    : '<tr><td colspan="4" class="empty">No confirmed customer history is available.</td></tr>';
}

function renderCustomersOverview(overview) {
  document.querySelector("#customers-summary-total").textContent = overview.total_customers;
  document.querySelector("#customers-summary-repeat").textContent = overview.repeat_customers;
  document.querySelector("#customers-summary-rate").textContent = `${overview.repeat_rate}%`;
  document.querySelector("#customers-summary-bookings").textContent = overview.confirmed_bookings;
  document.querySelector("#customers-hours-body").innerHTML = customerRankingRows(overview.top_by_hours);
  document.querySelector("#customers-amount-body").innerHTML = customerRankingRows(overview.top_by_amount);
  document.querySelector("#recent-customers-body").innerHTML = overview.recent_customers.length
    ? overview.recent_customers.map((item) => `<tr>
      <td>${customerIdentityCell(item)}</td>
      <td>${safe(formatDate(item.last_booking_date))}<small>${safe(displayTime(item.last_booking_start_time))}</small></td>
      <td>${safe(item.last_space_name)}</td>
      <td>${item.booking_count}</td>
      <td>${safe(hoursLabel(item.booked_hours))}</td>
      <td>${safe(currency.format(item.booking_amount))}</td>
    </tr>`).join("")
    : '<tr><td colspan="6" class="empty">No confirmed customer history is available.</td></tr>';
}

function renderCustomersMonth(overview) {
  const target = document.querySelector("#customers-month-stats");
  target.innerHTML = `<article class="dark"><p>ACTIVE CUSTOMERS</p><strong>${overview.active_customers}</strong><small>Customers with a confirmed session this month</small></article>
    <article><p>NEW CUSTOMERS</p><strong>${overview.new_customers}</strong><small>First confirmed session in this period</small></article>
    <article><p>RETURNING CUSTOMERS</p><strong>${overview.returning_customers}</strong><small>Previously confirmed customers who returned</small></article>
    <article><p>RETURNING RATE</p><strong>${overview.returning_rate}%</strong><small>Returning share of active customers</small></article>`;
}

async function loadCustomersMonthOverview() {
  const target = document.querySelector("#customers-month-stats");
  target.innerHTML = '<p class="analytics-empty">Loading customer mix...</p>';
  const query = appendOverviewSpace(new URLSearchParams({ month: customersMonth.value }), customersOverviewFilters);
  try {
    const overview = await overviewPanelApi("customers-month", `/api/admin/overview/customers/month?${query}`);
    if (!overview) return;
    document.querySelector("#customers-month-title").textContent = monthLabel(overview.month);
    renderCustomersMonth(overview);
  } catch (error) {
    showOverviewError("#customers-overview-message", error);
    target.innerHTML = '<p class="analytics-empty">Customer mix could not be loaded.</p>';
  }
}

async function loadCustomersOverview() {
  const requestToken = ++customersOverviewRequestToken;
  if (customersOverviewRequestController) customersOverviewRequestController.abort();
  customersOverviewRequestController = new AbortController();
  const monthLoad = loadCustomersMonthOverview();
  const message = document.querySelector("#customers-overview-message");
  message.hidden = true;
  customersOverviewFilters.setAttribute("aria-busy", "true");
  ["#customers-summary-total", "#customers-summary-repeat", "#customers-summary-rate", "#customers-summary-bookings"].forEach((selector) => {
    document.querySelector(selector).textContent = "...";
  });
  document.querySelector("#customers-hours-body").innerHTML = '<tr><td colspan="4" class="empty">Loading customers...</td></tr>';
  document.querySelector("#customers-amount-body").innerHTML = '<tr><td colspan="4" class="empty">Loading customers...</td></tr>';
  document.querySelector("#recent-customers-body").innerHTML = '<tr><td colspan="6" class="empty">Loading customers...</td></tr>';
  const query = appendOverviewSpace(new URLSearchParams(), customersOverviewFilters);
  try {
    const overview = await api(`/api/admin/overview/customers?${query}`, { signal: customersOverviewRequestController.signal });
    if (requestToken !== customersOverviewRequestToken) return;
    renderCustomersOverview(overview);
  } catch (error) {
    if (error.name === "AbortError") return;
    showOverviewError("#customers-overview-message", error);
  } finally {
    if (requestToken === customersOverviewRequestToken) customersOverviewFilters.setAttribute("aria-busy", "false");
    await monthLoad;
  }
}

function renderUnavailabilityChart(chartSelector, items, emptyMessage) {
  const chart = document.querySelector(chartSelector);
  const visibleItems = items.filter((item) => Number(item.blocked_hours || 0) > 0);
  const total = visibleItems.reduce((sum, item) => sum + Number(item.blocked_hours || 0), 0);
  if (!visibleItems.length || !total) {
    chart.innerHTML = `<p class="analytics-empty">${safe(emptyMessage)}</p>`;
    return;
  }
  const colors = ["#ff5b35", "#11110f", "#416b53", "#d8a034", "#7c6aa6", "#3f7c85", "#a44a6f", "#8a7455"];
  let position = 0;
  const slices = visibleItems.map((item, index) => {
    const blockedHours = Number(item.blocked_hours || 0);
    const start = position / total * 100;
    position += blockedHours;
    const end = position / total * 100;
    return {
      ...item,
      blockedHours,
      percent: percentage(blockedHours, total),
      color: colors[index % colors.length],
      gradient: `${colors[index % colors.length]} ${start}% ${end}%`,
    };
  });
  const accessibleLabel = slices
    .map((item) => `${item.reason}: ${hoursLabel(item.blockedHours)}, ${item.percent}%`)
    .join(". ");
  chart.innerHTML = `<div class="unavailability-pie-layout">
    <div class="unavailability-pie" style="background:conic-gradient(${slices.map((item) => item.gradient).join(",")})" role="img" aria-label="${safeAttr(accessibleLabel)}" title="${safeAttr(accessibleLabel)}"></div>
    <ul class="unavailability-pie-legend" aria-label="Blocked hours by reason">
      ${slices.map((item) => `<li><i style="background:${item.color}"></i><span><b>${safe(item.reason)}</b><small>${safe(hoursLabel(item.blockedHours))} · ${item.percent}%</small></span></li>`).join("")}
    </ul>
  </div>`;
}

function renderUnavailabilityTrend(items) {
  const chart = document.querySelector("#unavailability-trend-chart");
  const maximum = Math.max(...items.map((item) => Number(item.blocked_hours || 0)), 0);
  if (!maximum) {
    chart.innerHTML = '<p class="analytics-empty">No blocked studio time for this year.</p>';
    return;
  }
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  chart.innerHTML = `<div class="blocked-trend-scroll"><div class="blocked-trend-bars">${items.map((item) => {
    const blockedHours = Number(item.blocked_hours || 0);
    const height = blockedHours / maximum * 100;
    const details = `${monthNames[item.month - 1]}: ${hoursLabel(blockedHours)} blocked`;
    return `<article class="blocked-trend-column" role="img" aria-label="${safeAttr(details)}" title="${safeAttr(details)}">
      <small>${safe(hoursLabel(blockedHours))}</small>
      <div class="blocked-trend-track"><i style="height:${height}%"></i></div>
      <b>${monthNames[item.month - 1]}</b>
    </article>`;
  }).join("")}</div></div>`;
}

function renderUnavailabilityStudioComparison(items) {
  const chart = document.querySelector("#unavailability-studio-chart");
  const maximum = Math.max(...items.map((item) => Number(item.blocked_hours || 0)), 0);
  if (!maximum) {
    chart.innerHTML = '<p class="analytics-empty">No blocked studio time for this month.</p>';
    return;
  }
  chart.innerHTML = items.map((item) => {
    const blockedHours = Number(item.blocked_hours || 0);
    const width = blockedHours / maximum * 100;
    return `<article class="analytics-bar unavailability-studio-bar">
      <div><b>${safe(item.space_name)}</b><span>${safe(hoursLabel(blockedHours))}</span></div>
      <div class="analytics-bar-track" role="img" aria-label="${safeAttr(`${item.space_name}: ${hoursLabel(blockedHours)} blocked`)}"><i style="width:${width}%"></i></div>
    </article>`;
  }).join("");
}

function renderUpcomingBlocks(items) {
  const body = document.querySelector("#upcoming-blocks-body");
  body.innerHTML = items.length
    ? items.map((item) => `<tr>
      <td>${safe(formatDate(item.booking_date))}<small>${safe(displayTime(item.start_time))} to ${safe(displayTime(item.end_time))}</small></td>
      <td>${safe(item.space_name)}</td>
      <td>${safe(item.reason)}${item.details ? `<small>${safe(item.details)}</small>` : ""}</td>
      <td>${safe(item.collaboration_name || "—")}</td>
      <td>${safe(hoursLabel(item.duration_hours))}</td>
    </tr>`).join("")
    : '<tr><td colspan="5" class="empty">No upcoming blocked slots in this date range.</td></tr>';
}

function syncCollaborationPeriodFilters() {
  const isYear = unavailabilityOverviewFilters.elements.collaboration_period.value === "year";
  document.querySelector("[data-collaboration-month]").hidden = isYear;
  document.querySelector("[data-collaboration-year]").hidden = !isYear;
}

function renderCollaborationUsage(overview) {
  collaborationRecords = new Map(overview.records.map((item) => [String(item.id), item]));
  document.querySelector("#collaboration-total-hours").textContent = hoursLabel(overview.total_hours);
  document.querySelector("#collaboration-total-sessions").textContent = overview.total_sessions;
  document.querySelector("#collaboration-unique-count").textContent = overview.unique_collaborators;
  document.querySelector("#collaboration-usage-title").textContent = overview.period === "year"
    ? String(overview.year)
    : monthLabel(overview.month);

  const chart = document.querySelector("#collaboration-usage-chart");
  const maximum = Math.max(...overview.collaborators.map((item) => Number(item.blocked_hours || 0)), 0);
  chart.innerHTML = maximum
    ? overview.collaborators.map((item) => {
      const width = Number(item.blocked_hours || 0) / maximum * 100;
      return `<article class="analytics-bar collaboration-usage-bar">
        <div><b>${safe(item.collaborator_name)}</b><span>${safe(hoursLabel(item.blocked_hours))} · ${item.sessions} session${item.sessions === 1 ? "" : "s"}</span></div>
        <div class="analytics-bar-track" role="img" aria-label="${safeAttr(`${item.collaborator_name}: ${hoursLabel(item.blocked_hours)}`)}"><i style="width:${width}%"></i></div>
      </article>`;
    }).join("")
    : '<p class="analytics-empty">No collaboration blocks for this period.</p>';

  const body = document.querySelector("#collaboration-usage-body");
  body.innerHTML = overview.records.length
    ? overview.records.map((item) => {
      const name = item.collaborator_name
        ? safe(item.collaborator_name)
        : '<span class="collaboration-missing">Details missing</span>';
      const recordedBy = item.recorded_by
        ? `${safe(item.recorded_by)}${item.recorded_at ? `<small>${safe(formatDateTime(item.recorded_at))}</small>` : ""}`
        : "—";
      const action = isOwner()
        ? `<button type="button" class="manage-booking collaboration-details-action" data-collaboration-block-id="${item.id}">${item.details_missing ? "Add Details" : "Edit Details"}</button>`
        : "—";
      return `<tr>
        <td>${safe(formatDate(item.booking_date))}<small>${safe(displayTime(item.start_time))} to ${safe(displayTime(item.end_time))}</small></td>
        <td>${safe(item.space_name)}</td>
        <td>${name}${item.collaborator_contact ? `<small>${safe(item.collaborator_contact)}</small>` : ""}</td>
        <td>${safe(item.collaborator_phone || "—")}</td>
        <td>${safe(item.collaborator_email || "—")}</td>
        <td>${safe(item.collaboration_details || "—")}</td>
        <td>${safe(hoursLabel(item.duration_hours))}</td>
        <td>${recordedBy}</td>
        <td>${action}</td>
      </tr>`;
    }).join("")
    : '<tr><td colspan="9" class="empty">No collaboration blocks for this period.</td></tr>';
}

async function loadCollaborationUsageOverview() {
  const chart = document.querySelector("#collaboration-usage-chart");
  const body = document.querySelector("#collaboration-usage-body");
  chart.innerHTML = '<p class="analytics-empty">Loading collaboration usage...</p>';
  body.innerHTML = '<tr><td colspan="9" class="empty">Loading collaboration records...</td></tr>';
  const period = unavailabilityOverviewFilters.elements.collaboration_period.value;
  const query = appendOverviewSpace(new URLSearchParams({
    period,
    month: unavailabilityOverviewFilters.elements.collaboration_month.value,
    year: unavailabilityOverviewFilters.elements.collaboration_year.value,
  }), unavailabilityOverviewFilters);
  try {
    const overview = await overviewPanelApi("unavailability-collaborations", `/api/admin/overview/unavailability/collaborations?${query}`);
    if (!overview) return;
    renderCollaborationUsage(overview);
  } catch (error) {
    showOverviewError("#unavailability-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Collaboration usage could not be loaded.</p>';
    body.innerHTML = '<tr><td colspan="8" class="empty">Collaboration records could not be loaded.</td></tr>';
  }
}

async function loadUpcomingBlocksOverview() {
  const body = document.querySelector("#upcoming-blocks-body");
  const dateFrom = unavailabilityOverviewFilters.elements.date_from.value;
  const dateTo = unavailabilityOverviewFilters.elements.date_to.value;
  if (!dateFrom || !dateTo || dateFrom > dateTo) return;
  body.innerHTML = '<tr><td colspan="5" class="empty">Loading blocked slots...</td></tr>';
  const query = appendOverviewSpace(new URLSearchParams({
    date_from: dateFrom,
    date_to: dateTo,
  }), unavailabilityOverviewFilters);
  try {
    const overview = await overviewPanelApi("unavailability-upcoming", `/api/admin/overview/unavailability/upcoming?${query}`);
    if (!overview) return;
    renderUpcomingBlocks(overview.blocks);
  } catch (error) {
    showOverviewError("#unavailability-overview-message", error);
    body.innerHTML = '<tr><td colspan="5" class="empty">Blocked slots could not be loaded.</td></tr>';
  }
}

async function loadUnavailabilityMonthOverview() {
  const chart = document.querySelector("#unavailability-month-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading blocked time...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    month: unavailabilityOverviewFilters.elements.month.value,
  }), unavailabilityOverviewFilters);
  try {
    const overview = await overviewPanelApi("unavailability-month", `/api/admin/overview/unavailability/month?${query}`);
    if (!overview) return;
    document.querySelector("#unavailability-month-title").textContent = monthLabel(overview.month);
    renderUnavailabilityChart("#unavailability-month-chart", overview.reasons, "No blocked studio time for this month.");
  } catch (error) {
    showOverviewError("#unavailability-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Blocked time could not be loaded.</p>';
  }
}

async function loadUnavailabilityYearOverview() {
  const chart = document.querySelector("#unavailability-year-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading blocked time...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    year: unavailabilityOverviewFilters.elements.year.value,
  }), unavailabilityOverviewFilters);
  try {
    const overview = await overviewPanelApi("unavailability-year", `/api/admin/overview/unavailability/year?${query}`);
    if (!overview) return;
    document.querySelector("#unavailability-year-title").textContent = String(overview.year);
    renderUnavailabilityChart("#unavailability-year-chart", overview.reasons, "No blocked studio time for this year.");
  } catch (error) {
    showOverviewError("#unavailability-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Blocked time could not be loaded.</p>';
  }
}

async function loadUnavailabilityTrendOverview() {
  const chart = document.querySelector("#unavailability-trend-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading blocked-hours trend...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    year: unavailabilityOverviewFilters.elements.trend_year.value,
  }), unavailabilityOverviewFilters);
  try {
    const overview = await overviewPanelApi("unavailability-trend", `/api/admin/overview/unavailability/trend?${query}`);
    if (!overview) return;
    document.querySelector("#unavailability-trend-title").textContent = String(overview.year);
    renderUnavailabilityTrend(overview.months);
  } catch (error) {
    showOverviewError("#unavailability-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Blocked-hours trend could not be loaded.</p>';
  }
}

async function loadUnavailabilityStudioOverview() {
  const chart = document.querySelector("#unavailability-studio-chart");
  chart.innerHTML = '<p class="analytics-empty">Loading studio comparison...</p>';
  const query = appendOverviewSpace(new URLSearchParams({
    month: unavailabilityOverviewFilters.elements.studio_month.value,
  }), unavailabilityOverviewFilters);
  try {
    const overview = await overviewPanelApi("unavailability-studios", `/api/admin/overview/unavailability/studios?${query}`);
    if (!overview) return;
    document.querySelector("#unavailability-studio-title").textContent = monthLabel(overview.month);
    renderUnavailabilityStudioComparison(overview.studios);
  } catch (error) {
    showOverviewError("#unavailability-overview-message", error);
    chart.innerHTML = '<p class="analytics-empty">Studio comparison could not be loaded.</p>';
  }
}

async function loadUnavailabilityOverview() {
  const requestToken = ++unavailabilityRequestToken;
  if (unavailabilityRequestController) unavailabilityRequestController.abort();
  unavailabilityRequestController = new AbortController();
  const panelLoads = Promise.all([
    loadUpcomingBlocksOverview(),
    loadUnavailabilityMonthOverview(),
    loadUnavailabilityYearOverview(),
    loadUnavailabilityTrendOverview(),
    loadUnavailabilityStudioOverview(),
    loadCollaborationUsageOverview(),
  ]);
  const message = document.querySelector("#unavailability-overview-message");
  message.hidden = true;
  unavailabilityOverviewFilters.setAttribute("aria-busy", "true");
  document.querySelector("#unavailability-total").textContent = "...";
  document.querySelector("#upcoming-blocks-body").innerHTML = '<tr><td colspan="5" class="empty">Loading blocked slots...</td></tr>';
  document.querySelector("#unavailability-month-chart").innerHTML = '<p class="analytics-empty">Loading blocked time...</p>';
  document.querySelector("#unavailability-year-chart").innerHTML = '<p class="analytics-empty">Loading blocked time...</p>';
  document.querySelector("#unavailability-trend-chart").innerHTML = '<p class="analytics-empty">Loading blocked-hours trend...</p>';
  document.querySelector("#unavailability-studio-chart").innerHTML = '<p class="analytics-empty">Loading studio comparison...</p>';
  const query = new URLSearchParams({
    month: unavailabilityOverviewFilters.elements.month.value,
    year: unavailabilityOverviewFilters.elements.year.value,
    date_from: unavailabilityOverviewFilters.elements.date_from.value,
    date_to: unavailabilityOverviewFilters.elements.date_to.value,
  });
  if (unavailabilityOverviewFilters.elements.space_id.value) {
    query.set("space_id", unavailabilityOverviewFilters.elements.space_id.value);
  }
  try {
    const overview = await api(`/api/admin/overview/unavailability?${query}`, { signal: unavailabilityRequestController.signal });
    if (requestToken !== unavailabilityRequestToken) return;
    document.querySelector("#unavailability-total").textContent = hoursLabel(overview.summary_total_blocked_hours);
  } catch (error) {
    if (error.name === "AbortError") return;
    showOverviewError("#unavailability-overview-message", error);
  } finally {
    if (requestToken === unavailabilityRequestToken) unavailabilityOverviewFilters.setAttribute("aria-busy", "false");
    await panelLoads;
  }
}

function loadDashboardAnalytics() {
  return Promise.all([
    loadFundsOverview(),
    loadBookingsOverview(),
    loadCustomersOverview(),
    loadUnavailabilityOverview(),
  ]);
}

function notifiedAlertIds() {
  try {
    return new Set(JSON.parse(localStorage.getItem("ynf_notified_alerts") || "[]"));
  } catch {
    return new Set();
  }
}

function rememberNotifiedAlert(id) {
  const ids = notifiedAlertIds();
  ids.add(id);
  try {
    localStorage.setItem("ynf_notified_alerts", JSON.stringify([...ids].slice(-100)));
  } catch {
    // In-dashboard alerts still work when browser storage is unavailable.
  }
}

function updateDesktopAlertsButton() {
  if (!("Notification" in window)) {
    desktopAlertsButton.textContent = "Desktop alerts unavailable";
    desktopAlertsButton.disabled = true;
    return;
  }
  if (Notification.permission === "granted") {
    desktopAlertsButton.textContent = "Desktop alerts on";
    desktopAlertsButton.disabled = true;
  } else if (Notification.permission === "denied") {
    desktopAlertsButton.textContent = "Desktop alerts blocked";
    desktopAlertsButton.disabled = true;
  } else {
    desktopAlertsButton.textContent = "Enable desktop alerts";
    desktopAlertsButton.disabled = false;
  }
}

function sendDesktopAlerts(alerts) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const notified = notifiedAlertIds();
  alerts.forEach((alert) => {
    if (notified.has(alert.id)) return;
    new Notification(alert.title, {
      body: `${alert.message} · ${alert.reference}`,
      tag: alert.id,
    });
    rememberNotifiedAlert(alert.id);
  });
}

function alertCard(alert) {
  const kindClass = alert.kind.replaceAll("_", "-");
  const label = alert.kind === "new_booking"
    ? "New booking"
    : alert.kind === "booking_request"
      ? "Booking request"
      : alert.kind === "booking_expired"
        ? "Booking expired"
        : alert.kind === "payment_issue"
          ? "Payment issue"
          : alert.kind === "starts_soon" ? "Starting soon" : "Session ending";
  const seenButton = alert.notification_id && !alert.is_read
    ? `<button type="button" data-read-alert="${alert.notification_id}">Mark seen</button>`
    : "";
  const readClass = alert.is_read ? " is-read" : "";
  return `<article class="alert-card ${safeAttr(kindClass)}${readClass}">
    <div class="alert-card-kicker"><b>${safe(label)}</b><span>${safe(alert.reference)}</span></div>
    <h3>${safe(alert.title)}</h3>
    <p>${safe(alert.message)}</p>
    <footer><small>${safe(formatDate(alert.booking_date))} · ${safe(displayTime(alert.start_time))} to ${safe(displayTime(alert.end_time))}</small><div class="alert-card-controls"><button type="button" data-view-alert-booking="${alert.booking_id}" data-alert-space="${safeAttr(alert.space_id)}" data-notification-id="${alert.notification_id || ""}">View</button>${seenButton}</div></footer>
  </article>`;
}

function filteredAlerts() {
  const bookings = alertFilter === "unread"
    ? alertsPayload.new_bookings.filter((alert) => !alert.is_read)
    : alertsPayload.new_bookings;
  return [...alertsPayload.operational, ...bookings];
}

function renderAlertList() {
  const alerts = filteredAlerts();
  alertList.innerHTML = alerts.length
    ? alerts.map(alertCard).join("")
    : '<p class="alerts-clear">No notifications</p>';
}

function renderAlerts(payload) {
  alertsPayload = payload;
  renderAlertList();
  const activeAlerts = [...payload.operational, ...payload.new_bookings.filter((alert) => !alert.is_read)];
  const count = document.querySelector("#alert-count");
  count.textContent = activeAlerts.length;
  count.hidden = activeAlerts.length === 0;
  alertBell.classList.toggle("has-alerts", activeAlerts.length > 0);
  alertBell.setAttribute(
    "aria-label",
    activeAlerts.length ? `Open notifications, ${activeAlerts.length} unread` : "Open notifications",
  );
  document.querySelector("#read-all-alerts").hidden = payload.unread_count === 0;
  sendDesktopAlerts(activeAlerts);
}

async function loadAlerts() {
  try {
    renderAlerts(await api("/api/admin/alerts"));
  } catch (error) {
    if (error.status === 401) handleDashboardError(error);
    else alertList.innerHTML = `<p class="alerts-clear">Alerts could not be refreshed. ${safe(error.message)}</p>`;
  }
}

function startAlertPolling() {
  if (alertPollTimer) window.clearInterval(alertPollTimer);
  alertPollTimer = window.setInterval(loadAlerts, 30000);
}

function setAlertPanel(open) {
  alertCenter.hidden = !open;
  alertBell.setAttribute("aria-expanded", String(open));
}

function setAccountMenu(open) {
  accountMenuPanel.hidden = !open;
  accountMenuButton.setAttribute("aria-expanded", String(open));
}

function loadBookingColumnPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(BOOKING_COLUMN_STORAGE_KEY) || "null");
    if (Array.isArray(saved)) {
      const visible = new Set(
        saved.filter((column) => BOOKING_COLUMNS.includes(column) && column !== "actions"),
      );
      visible.add("actions");
      return visible;
    }
  } catch (error) {
    // Storage can be unavailable in private browsing; use the default layout in that case.
  }
  return new Set(DEFAULT_BOOKING_COLUMNS);
}

function saveBookingColumnPreferences() {
  try {
    localStorage.setItem(BOOKING_COLUMN_STORAGE_KEY, JSON.stringify([...visibleBookingColumns]));
  } catch (error) {
    // The selected layout still applies for the current page when storage is unavailable.
  }
}

function visibleBookingColumnCount() {
  return BOOKING_COLUMNS.filter((column) => visibleBookingColumns.has(column)).length;
}

function applyBookingColumnVisibility() {
  LOCKED_BOOKING_COLUMNS.forEach((column) => visibleBookingColumns.add(column));
  const visibleOrder = [...visibleBookingColumns]
    .filter((column) => BOOKING_COLUMNS.includes(column) && column !== "actions");
  const hiddenOrder = BOOKING_COLUMNS
    .filter((column) => column !== "actions" && !visibleBookingColumns.has(column));
  const columnOrder = [...visibleOrder, ...hiddenOrder, "actions"];
  document.querySelectorAll("#bookings-table tr").forEach((row) => {
    const cells = new Map(
      [...row.querySelectorAll("[data-table-column]")]
        .map((cell) => [cell.dataset.tableColumn, cell]),
    );
    columnOrder.forEach((column) => {
      if (cells.has(column)) row.append(cells.get(column));
    });
  });
  document.querySelectorAll("#bookings-table [data-table-column]").forEach((cell) => {
    cell.hidden = !visibleBookingColumns.has(cell.dataset.tableColumn);
  });
  document.querySelectorAll("[data-booking-column-toggle]").forEach((checkbox) => {
    checkbox.checked = visibleBookingColumns.has(checkbox.value);
  });
  document.querySelectorAll("#bookings-body .empty").forEach((cell) => {
    cell.colSpan = visibleBookingColumnCount();
  });
}

function setBookingColumnsPanel(open) {
  bookingColumnsPanel.hidden = !open;
  bookingColumnsButton.setAttribute("aria-expanded", String(open));
}

function bookingEmptyRow(message) {
  return `<tr><td colspan="${visibleBookingColumnCount()}" class="empty">${safe(message)}</td></tr>`;
}

async function loadBookings() {
  const requestToken = ++bookingsRequestToken;
  if (bookingsRequestController) bookingsRequestController.abort();
  bookingsRequestController = new AbortController();
  const query = bookingFilterQuery();
  document.querySelector("#booking-export").href = `/api/admin/bookings/export.csv?${query}`;
  const body = document.querySelector("#bookings-body");
  body.innerHTML = bookingEmptyRow("Loading bookings…");
  document.querySelector("#booking-count").textContent = "Loading bookings…";
  bookingFilters.setAttribute("aria-busy", "true");
  try {
    const bookings = await api(`/api/admin/bookings?${query}`, { signal: bookingsRequestController.signal });
    if (requestToken !== bookingsRequestToken) return;
    adminBookings = bookings;
    body.innerHTML = bookings.length ? bookings.map(bookingRow).join("") : bookingEmptyRow("No bookings match these filters.");
    applyBookingColumnVisibility();
    document.querySelector("#booking-count").textContent = `${bookings.length} booking${bookings.length === 1 ? "" : "s"} shown`;
  } catch (error) {
    if (error.name === "AbortError") return;
    body.innerHTML = bookingEmptyRow("Bookings could not be loaded.");
    handleDashboardError(error);
  } finally {
    if (requestToken === bookingsRequestToken) bookingFilters.setAttribute("aria-busy", "false");
  }
}

function bookingFilterQuery() {
  const formData = new FormData(bookingFilters);
  const query = new URLSearchParams();
  if (formData.get("space_id")) query.set("space_id", formData.get("space_id"));
  if (formData.get("q")) query.set("q", formData.get("q"));
  if (formData.get("status")) query.set("status", formData.get("status"));
  if (formData.get("date_from")) query.set("date_from", formData.get("date_from"));
  if (formData.get("date_to")) query.set("date_to", formData.get("date_to"));
  return query;
}

function bookingRow(booking) {
  const date = booking.booking_date ? formatDate(booking.booking_date) : "Not scheduled";
  const time = booking.start_time ? `${displayTime(booking.start_time)} to ${displayTime(booking.end_time)}` : "Not available";
  const action = ["confirmed", "cancelled"].includes(booking.status)
    ? `<button type="button" class="manage-booking" data-booking-id="${booking.id}">${isOwner() ? "Manage" : "View"}</button>`
    : "Not available";
  const purpose = booking.purpose || "Not provided";
  const terms = booking.terms_accepted
    ? '<span class="status status-confirmed">Accepted</span>'
    : '<span class="status status-void">Not accepted</span>';
  const paymentLabel = booking.payment_method
    ? `${paymentFlowLabel(booking.payment_mode)} / ${booking.payment_method.replaceAll("_", " ")}`
    : paymentFlowLabel(booking.payment_mode);
  return `<tr>
    <td data-table-column="schedule">${safe(date)}<small>${safe(time)}</small></td>
    <td data-table-column="customer"><b>${safe(booking.customer_name || "Incomplete booking")}</b><small>${safe(booking.phone_number || "Phone not available")}</small></td>
    <td data-table-column="purpose" class="booking-purpose-cell" title="${safeAttr(purpose)}"><span>${safe(purpose)}</span></td>
    <td data-table-column="payment"><span class="status status-${safe(booking.payment_status)}">${safe(readableLabel(booking.payment_status))}</span></td>
    <td data-table-column="status"><span class="status status-${safe(booking.status)}">${safe(readableLabel(booking.status))}</span></td>
    <td data-table-column="reference" hidden><b>${safe(booking.reference)}</b><small>${safe(paymentLabel)}</small></td>
    <td data-table-column="terms" hidden>${terms}</td>
    <td data-table-column="value" hidden>${safe(currency.format(booking.total_amount))}<small>Paid ${safe(currency.format(booking.amount_paid || 0))} · Balance ${safe(currency.format(booking.balance_due || 0))}</small></td>
    <td data-table-column="actions">${action}</td>
  </tr>`;
}

function formatDate(value) {
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    .format(new Date(`${value}T12:00:00`));
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  }).format(new Date(value));
}

function displayTime(value) {
  if (!value) return "Not available";
  const [hours, minutes] = value.split(":").map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours >= 12 ? "PM" : "AM"}`;
}

function halfHourOptions(selected = "", startIndex = 0, endIndex = 48, showRange = false) {
  return Array.from({ length: endIndex - startIndex }, (_, offset) => {
    const minutes = (startIndex + offset) * 30;
    const value = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    const rangeEndMinutes = (minutes + 30) % (24 * 60);
    const rangeEnd = `${String(Math.floor(rangeEndMinutes / 60)).padStart(2, "0")}:${String(rangeEndMinutes % 60).padStart(2, "0")}`;
    const label = showRange ? `${displayTime(value)} - ${displayTime(rangeEnd)}` : displayTime(value);
    return `<option value="${value}"${value === selected ? " selected" : ""}>${label}</option>`;
  }).join("");
}

function durationOptions(selected = 1) {
  return Array.from({ length: 23 }, (_, index) => {
    const value = 1 + (index / 2);
    return `<option value="${value}"${value === Number(selected) ? " selected" : ""}>${value} hour${value === 1 ? "" : "s"}</option>`;
  }).join("");
}

function studioById(spaceId) {
  return studioSettings.find((studio) => studio.id === spaceId);
}

function setupOfflineBookingOptions({ refreshAmount = true } = {}) {
  if (!studioSettings.length) return;
  const studio = studioById(offlineBookingForm.elements.space_id.value) || studioSettings[0];
  offlineBookingForm.elements.space_id.value = studio.id;
  const minimumHours = 0.5;

  const startSelect = offlineBookingForm.elements.start_time;
  const previousStart = startSelect.value;
  const openingIndex = timeToMinutes(studio.opening_time) / 30;
  const latestStartIndex = (timeToMinutes(studio.closing_time) / 30) - (minimumHours * 2);
  startSelect.innerHTML = halfHourOptions(previousStart, openingIndex, latestStartIndex + 1, true);
  if (!startSelect.value && startSelect.options.length) startSelect.selectedIndex = 0;

  const startMinutes = timeToMinutes(startSelect.value || studio.opening_time);
  const remainingHours = (timeToMinutes(studio.closing_time) - startMinutes) / 60;
  const maximumDuration = Math.min(studio.max_duration_hours, remainingHours);
  const durationSelect = offlineBookingForm.elements.duration_hours;
  const previousDuration = Number(durationSelect.value || minimumHours);
  const durationCount = Math.max(0, Math.floor((maximumDuration - minimumHours) * 2) + 1);
  durationSelect.innerHTML = Array.from({ length: durationCount }, (_, index) => {
    const value = minimumHours + (index / 2);
    const label = value === minimumHours ? "30 minutes" : `${value} hour${value === 1 ? "" : "s"}`;
    return `<option value="${value}">${label}</option>`;
  }).join("");
  durationSelect.value = String(Math.min(Math.max(previousDuration, minimumHours), maximumDuration));

  const purposeSelect = offlineBookingForm.elements.purpose;
  const previousPurpose = purposeSelect.value;
  purposeSelect.innerHTML = studio.booking_purposes.map((purpose) =>
    `<option value="${safeAttr(purpose)}">${safe(purpose)}</option>`
  ).join("");
  if (studio.booking_purposes.includes(previousPurpose)) purposeSelect.value = previousPurpose;

  if (refreshAmount) {
    offlineBookingForm.elements.total_amount.value = String(
      Math.round(studio.hourly_rate * Number(durationSelect.value || 0)),
    );
  }
}

function openOfflineBookingModal() {
  offlineBookingForm.reset();
  offlineBookingForm.elements.duration_hours.replaceChildren();
  syncPaymentMethodSelect(
    "pay_at_studio",
    offlineBookingForm.elements.payment_method,
  );
  offlineBookingForm.elements.booking_date.value = localDate();
  const filteredSpace = bookingFilters.elements.space_id.value;
  if (studioSettings.some((studio) => studio.id === filteredSpace && studio.is_active)) {
    offlineBookingForm.elements.space_id.value = filteredSpace;
  }
  setupOfflineBookingOptions();
  const message = document.querySelector("#offline-booking-message");
  message.textContent = "";
  message.hidden = true;
  document.querySelector("#create-offline-booking-button").disabled = false;
  offlineBookingModal.hidden = false;
  offlineBookingForm.elements.customer_name.focus();
}

function syncStudioSelects() {
  const selects = [
    bookingFilters.elements.space_id,
    availabilityFilters.elements.space_id,
    bookingEditForm.elements.space_id,
    offlineBookingForm.elements.space_id,
  ];
  selects.forEach((select) => {
    const previous = select.value;
    select.innerHTML = studioSettings.map((studio) =>
      `<option value="${safeAttr(studio.id)}">${safe(studio.name)}${studio.is_active ? "" : " (inactive)"}</option>`
    ).join("");
    if (studioSettings.some((studio) => studio.id === previous)) select.value = previous;
  });
  const bookingsOverviewSpaceSelect = bookingsOverviewFilters.elements.space_id;
  const previousBookingsOverviewSpace = bookingsOverviewSpaceSelect.value;
  bookingsOverviewSpaceSelect.innerHTML = [
    '<option value="">All Spaces</option>',
    ...studioSettings.map((studio) =>
      `<option value="${safeAttr(studio.id)}">${safe(studio.name)}</option>`
    ),
  ].join("");
  if (studioSettings.some((studio) => studio.id === previousBookingsOverviewSpace)) {
    bookingsOverviewSpaceSelect.value = previousBookingsOverviewSpace;
  }
  const customersOverviewSpaceSelect = customersOverviewFilters.elements.space_id;
  const previousCustomersOverviewSpace = customersOverviewSpaceSelect.value;
  customersOverviewSpaceSelect.innerHTML = [
    '<option value="">All Spaces</option>',
    ...studioSettings.map((studio) =>
      `<option value="${safeAttr(studio.id)}">${safe(studio.name)}</option>`
    ),
  ].join("");
  if (studioSettings.some((studio) => studio.id === previousCustomersOverviewSpace)) {
    customersOverviewSpaceSelect.value = previousCustomersOverviewSpace;
  }
  const fundsSpaceSelect = fundsOverviewFilters.elements.space_id;
  const previousFundsSpace = fundsSpaceSelect.value;
  fundsSpaceSelect.innerHTML = [
    '<option value="">All Spaces</option>',
    ...studioSettings.map((studio) =>
      `<option value="${safeAttr(studio.id)}">${safe(studio.name)}</option>`
    ),
  ].join("");
  if (studioSettings.some((studio) => studio.id === previousFundsSpace)) {
    fundsSpaceSelect.value = previousFundsSpace;
  }
  const unavailabilitySpaceSelect = unavailabilityOverviewFilters.elements.space_id;
  const previousUnavailabilitySpace = unavailabilitySpaceSelect.value;
  unavailabilitySpaceSelect.innerHTML = [
    '<option value="">All Spaces</option>',
    ...studioSettings.map((studio) =>
      `<option value="${safeAttr(studio.id)}">${safe(studio.name)}</option>`
    ),
  ].join("");
  if (studioSettings.some((studio) => studio.id === previousUnavailabilitySpace)) {
    unavailabilitySpaceSelect.value = previousUnavailabilitySpace;
  }
  setupHalfHourBlockOptions();
  setupBookingEditOptions();
  setupOfflineBookingOptions();
}

async function loadStudioSettings() {
  const root = document.querySelector("#studio-settings-list");
  if (isOwner()) root.innerHTML = '<p class="settings-empty">Loading studio settings…</p>';
  try {
    studioSettings = await api("/api/admin/studios");
    if (isOwner()) renderStudioSettings();
    syncStudioSelects();
  } catch (error) {
    if (isOwner()) root.innerHTML = `<p class="settings-empty">${safe(error.message)}</p>`;
    handleDashboardError(error);
  }
}

function renderAnnouncementPreview() {
  const enabled = announcementSettingsForm.elements.enabled.checked;
  const category = announcementSettingsForm.elements.category.value;
  const message = announcementSettingsForm.elements.message.value.trim();
  const labels = { news: "News", alert: "Alert", offer: "Offer", event: "Event" };
  document.querySelector("#announcement-character-count").textContent = announcementSettingsForm.elements.message.value.length;
  announcementSettingsPreview.dataset.category = category;
  announcementSettingsPreview.querySelector("span").textContent = enabled && message
    ? labels[category]
    : "PREVIEW";
  announcementSettingsPreview.querySelector("p").textContent = enabled && message
    ? message
    : "The announcement bar is currently hidden.";
  announcementSettingsPreview.classList.toggle("is-hidden-preview", !enabled || !message);
}

async function loadAnnouncementSettings() {
  if (!isOwner()) return;
  try {
    const announcement = await api("/api/admin/announcement");
    announcementSettingsForm.elements.enabled.checked = announcement.enabled;
    announcementSettingsForm.elements.category.value = announcement.category;
    announcementSettingsForm.elements.message.value = announcement.message;
    renderAnnouncementPreview();
  } catch (error) {
    showDashboardMessage("#announcement-settings-message", error.message, { autoHide: false, kind: "error" });
    if (error.status === 401) handleDashboardError(error);
  }
}

function renderStudioSettings() {
  const root = document.querySelector("#studio-settings-list");
  root.innerHTML = studioSettings.map((studio) => `
    <form class="studio-settings-form" data-studio-id="${safeAttr(studio.id)}">
      <div class="studio-settings-head">
        <div><p>${safe(studio.id.replaceAll("_", " "))}</p><h3>${safe(studio.name)}</h3><small>Public URL: /studios/${safe(studio.slug)}</small></div>
        <label class="studio-active"><input name="is_active" type="checkbox" ${studio.is_active ? "checked" : ""}> Accept new bookings</label>
      </div>
      <div class="studio-settings-fields">
        <label class="span-2"><span>Studio name</span><input name="name" value="${safeAttr(studio.name)}" minlength="2" maxlength="120" required></label>
        <label><span>Hourly rate (₹)</span><input name="hourly_rate" type="number" value="${studio.hourly_rate}" min="0" max="1000000" step="1" required></label>
        <label><span>Capacity</span><input name="capacity" type="number" value="${studio.capacity}" min="1" max="500" required></label>
        <label class="span-2"><span>Short description</span><textarea name="short_description" minlength="10" maxlength="300" required>${safe(studio.short_description)}</textarea></label>
        <label class="span-2"><span>Dimensions / capacity note</span><input name="dimensions" value="${safeAttr(studio.dimensions)}" minlength="2" maxlength="180" required></label>
        <label class="full"><span>Brochure / details</span><textarea name="brochure" minlength="10" maxlength="3000" required>${safe(studio.brochure)}</textarea></label>
        <label class="full"><span>Studio rules</span><textarea name="rules" minlength="10" maxlength="3000" required>${safe(studio.rules)}</textarea></label>
        <label class="span-2"><span>Equipment: one item per line</span><textarea name="equipment" maxlength="6050">${safe(studio.equipment.join("\n"))}</textarea></label>
        <label class="span-2"><span>Amenities: one item per line</span><textarea name="amenities" maxlength="6050">${safe(studio.amenities.join("\n"))}</textarea></label>
        <label class="full"><span>Purpose options: one dropdown option per line</span><textarea name="booking_purposes" maxlength="6050" required>${safe(studio.booking_purposes.join("\n"))}</textarea></label>
        <label class="full"><span>Cover image URL</span><input name="cover_image" type="url" value="${safeAttr(studio.cover_image)}" maxlength="1000" required></label>
        <label><span>Opening time</span><select name="opening_time" required>${halfHourOptions(studio.opening_time, 0, 47)}</select></label>
        <label><span>Closing time</span><select name="closing_time" required>${halfHourOptions(studio.closing_time, 1, 48)}</select></label>
        <label><span>Minimum duration</span><select name="min_duration_hours" required>${durationOptions(studio.min_duration_hours)}</select></label>
        <label><span>Maximum duration</span><select name="max_duration_hours" required>${durationOptions(studio.max_duration_hours)}</select></label>
      </div>
        <div class="studio-settings-actions"><button type="submit">Save studio settings</button></div>
    </form>
  `).join("");
}

async function loadStaffUsers() {
  if (!isOwner()) return;
  staffUsersList.innerHTML = '<p class="settings-empty">Loading staff users&hellip;</p>';
  try {
    const users = await api("/api/admin/staff-users");
    renderStaffUsers(users);
  } catch (error) {
    staffUsersList.innerHTML = `<p class="settings-empty">${safe(error.message)}</p>`;
    handleDashboardError(error);
  }
}

function renderStaffUsers(users) {
  const addButton = document.querySelector("#add-staff-user-button");
  addButton.disabled = users.length >= 2;
  addButton.textContent = users.length >= 2 ? "Two-user limit reached" : "Add staff user";
  if (!users.length) {
    staffUsersList.innerHTML = '<p class="settings-empty">No staff users have been added.</p>';
    return;
  }
  staffUsersList.innerHTML = users.map((user) => `
    <article class="staff-user-card" data-staff-user-id="${user.id}">
      <div class="staff-user-card-head">
        <div><h3>${safe(user.username)}</h3><p>View, export, block &amp; unblock access</p></div>
        <span class="status status-confirmed">Staff</span>
      </div>
      <div class="staff-user-card-actions">
        <label><span>New password</span><input data-staff-password type="password" minlength="10" maxlength="500" autocomplete="new-password" placeholder="At least 10 characters"></label>
        <button type="button" data-reset-staff-password>Reset password</button>
        <button class="staff-delete" type="button" data-delete-staff-user>Remove</button>
      </div>
    </article>
  `).join("");
}

function hideDashboardMessage(message) {
  const timer = dashboardMessageTimers.get(message);
  if (timer) window.clearTimeout(timer);
  dashboardMessageTimers.delete(message);
  message.hidden = true;
  message.replaceChildren();
}

function showDashboardMessage(target, text, { autoHide = true, kind = "success" } = {}) {
  const message = typeof target === "string" ? document.querySelector(target) : target;
  const previousTimer = dashboardMessageTimers.get(message);
  if (previousTimer) window.clearTimeout(previousTimer);

  const copy = document.createElement("span");
  copy.textContent = text;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "dashboard-message-close";
  close.setAttribute("aria-label", "Dismiss message");
  close.textContent = "×";
  close.addEventListener("click", () => hideDashboardMessage(message));

  message.replaceChildren(copy, close);
  message.classList.toggle("is-success", kind === "success");
  message.classList.toggle("is-error", kind === "error");
  message.setAttribute("role", kind === "error" ? "alert" : "status");
  message.hidden = false;

  if (autoHide) {
    dashboardMessageTimers.set(
      message,
      window.setTimeout(() => hideDashboardMessage(message), 10000),
    );
  }
}

function handleDashboardError(error) {
  if (error.status === 401) {
    showLogin("Your session has expired. Please sign in again.");
    return;
  }
  showDashboardMessage("#dashboard-message", error.message, { autoHide: false, kind: "error" });
}

function localDate(addDays = 0) {
  const value = new Date();
  value.setDate(value.getDate() + addDays);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function currentWeekRange() {
  const dayOfWeek = new Date().getDay() || 7;
  const mondayOffset = 1 - dayOfWeek;
  return {
    from: localDate(mondayOffset),
    to: localDate(mondayOffset + 6),
  };
}

function setupHalfHourBlockOptions() {
  if (!studioSettings.length) return;
  const startSelect = availabilityBlockForm.elements.start_time;
  const studio = studioById(availabilityFilters.elements.space_id.value) || studioSettings[0];
  const openingIndex = timeToMinutes(studio.opening_time) / 30;
  const closingIndex = timeToMinutes(studio.closing_time) / 30;
  const previous = startSelect.value;
  const selectedDate = availabilityFilters.elements.booking_date.value;
  const dayIsLoaded = currentAvailabilityDay
    && currentAvailabilityDay.space_id === studio.id
    && currentAvailabilityDay.booking_date === selectedDate;
  const slotsByStart = new Map((dayIsLoaded ? currentAvailabilityDay.slots : []).map((slot) => [slot.start_time, slot]));
  const values = Array.from({ length: Math.max(0, closingIndex - openingIndex) }, (_, offset) => {
    const minutes = (openingIndex + offset) * 30;
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  });
  const blockableStatuses = new Set(isOwner() ? ["available", "past"] : ["available"]);
  const firstAvailable = values.find((value) => blockableStatuses.has(slotsByStart.get(value)?.status)) || "";
  startSelect.innerHTML = values.map((value) => {
    const slot = slotsByStart.get(value);
    const available = blockableStatuses.has(slot?.status);
    const endValue = slot?.end_time || minutesToTime(timeToMinutes(value) + 30);
    const suffix = dayIsLoaded && !available
      ? ` (${String(slot?.status || "unavailable").replaceAll("_", " ")})`
      : "";
    return `<option value="${value}"${available ? "" : " disabled"}>${displayTime(value)} - ${displayTime(endValue)}${safe(suffix)}</option>`;
  }).join("");
  startSelect.value = blockableStatuses.has(slotsByStart.get(previous)?.status) ? previous : firstAvailable;
  syncBlockDurationOptions();
}

function syncBlockDurationOptions() {
  const studio = studioById(availabilityFilters.elements.space_id.value) || studioSettings[0];
  if (!studio) return;
  const startValue = availabilityBlockForm.elements.start_time.value;
  const durationSelect = availabilityBlockForm.elements.duration_hours;
  const button = document.querySelector("#block-time-button");
  const previousDuration = Number(durationSelect.value || 0.5);
  const selectedDate = availabilityFilters.elements.booking_date.value;
  const dayIsLoaded = currentAvailabilityDay
    && currentAvailabilityDay.space_id === studio.id
    && currentAvailabilityDay.booking_date === selectedDate;
  const startIndex = dayIsLoaded
    ? currentAvailabilityDay.slots.findIndex((slot) => slot.start_time === startValue)
    : -1;
  let contiguousHalfHours = 0;
  const blockableStatuses = new Set(isOwner() ? ["available", "past"] : ["available"]);
  if (startIndex >= 0) {
    for (const slot of currentAvailabilityDay.slots.slice(startIndex)) {
      if (!blockableStatuses.has(slot.status) || contiguousHalfHours >= MAX_BLOCK_DURATION_HOURS * 2) break;
      contiguousHalfHours += 1;
    }
  }
  const maximumDuration = contiguousHalfHours / 2;
  const optionCount = contiguousHalfHours;
  durationSelect.innerHTML = Array.from({ length: optionCount }, (_, index) => {
    const duration = 0.5 + (index / 2);
    const label = duration === 0.5 ? "30 minutes" : `${duration} hour${duration === 1 ? "" : "s"}`;
    return `<option value="${duration}">${label}</option>`;
  }).join("");
  if (maximumDuration) durationSelect.value = String(Math.max(0.5, Math.min(previousDuration, maximumDuration)));
  button.disabled = !startValue || !maximumDuration;
}

function syncCollaborationBlockFields() {
  const fields = availabilityBlockForm.querySelector("[data-collaboration-fields]");
  const isCollaboration = availabilityBlockForm.elements.reason.value === "Collaboration";
  fields.hidden = !isCollaboration;
  for (const field of fields.querySelectorAll("input")) {
    field.required = isCollaboration;
    field.disabled = !isCollaboration;
  }
}

function availableEditHalfHoursFrom(startTime) {
  if (!currentBookingEditDay) return 0;
  const startIndex = currentBookingEditDay.slots.findIndex((slot) => slot.start_time === startTime);
  if (startIndex < 0) return 0;
  let count = 0;
  for (const slot of currentBookingEditDay.slots.slice(startIndex)) {
    if (slot.status !== "available") break;
    count += 1;
  }
  return count;
}

function syncBookingEditDetails(booking) {
  const { space_id, duration_hours, purpose } = bookingEditForm.elements;
  const studio = studioById(space_id.value);
  const originalDuration = booking.duration_hours;
  const selectedDuration = Number(duration_hours.value);
  const durations = [originalDuration];
  if (studio) {
    const firstExtension = Math.max(originalDuration + 0.5, studio.min_duration_hours);
    for (let duration = firstExtension; duration <= studio.max_duration_hours; duration += 0.5) {
      durations.push(duration);
    }
  }
  duration_hours.replaceChildren(...durations.map((duration) =>
    new Option(`${duration} hour${duration === 1 ? "" : "s"}`, String(duration)),
  ));
  duration_hours.value = String(durations.includes(selectedDuration) ? selectedDuration : originalDuration);

  const selectedPurpose = purpose.value;
  const purposes = [...(studio?.booking_purposes || [])];
  if (booking.purpose && !purposes.includes(booking.purpose)) purposes.push(booking.purpose);
  purpose.replaceChildren(new Option("Choose a purpose", ""), ...purposes.map((label) => new Option(label, label)));
  purpose.value = purposes.includes(selectedPurpose) ? selectedPurpose : booking.purpose || "";
}

function setupBookingEditOptions(preferredStart = "") {
  if (!studioSettings.length) return;
  const startSelect = bookingEditForm.elements.start_time;
  const studio = studioById(bookingEditForm.elements.space_id.value) || studioSettings[0];
  const selectedDate = bookingEditForm.elements.booking_date.value;
  const previous = preferredStart || startSelect.value;
  const duration = Number(bookingEditForm.elements.duration_hours.value);
  const originalBooking = adminBookings.find(
    (booking) => booking.id === Number(bookingEditForm.elements.booking_id.value),
  );
  const keepsOriginalSchedule = originalBooking?.space_id === studio.id
    && originalBooking.booking_date === selectedDate
    && originalBooking.duration_hours === duration;
  const dayIsLoaded = currentBookingEditDay
    && currentBookingEditDay.space_id === studio.id
    && currentBookingEditDay.booking_date === selectedDate;
  if (!dayIsLoaded) {
    if (keepsOriginalSchedule && previous === originalBooking.start_time) {
      startSelect.replaceChildren(new Option(`${displayTime(previous)} (original start)`, previous));
      startSelect.disabled = false;
    } else if (previous) {
      startSelect.replaceChildren(new Option(`${displayTime(previous)} (checking availability)`, previous));
      startSelect.disabled = true;
    } else {
      startSelect.innerHTML = '<option value="">Checking live availability…</option>';
      startSelect.disabled = true;
    }
    syncBookingEditSaveState();
    return;
  }

  const requiredHalfHours = duration * 2;
  const validStarts = new Set();
  startSelect.innerHTML = currentBookingEditDay.slots.map((slot) => {
    const isCurrentStart = slot.start_time === previous;
    const availableHalfHours = availableEditHalfHoursFrom(slot.start_time);
    const slotIndex = currentBookingEditDay.slots.findIndex(
      (candidate) => candidate.start_time === slot.start_time,
    );
    const currentInterval = currentBookingEditDay.slots.slice(slotIndex, slotIndex + requiredHalfHours);
    const isOriginalSchedule = keepsOriginalSchedule && originalBooking.start_time === slot.start_time;
    const canKeepCurrentSchedule = Boolean(
      isCurrentStart
      && originalBooking
      && originalBooking.booking_date === selectedDate
      && originalBooking.start_time === slot.start_time
      && currentInterval.length === requiredHalfHours
      && currentInterval.every((candidate) => ["available", "past"].includes(candidate.status)),
    );
    const selectable = (
      slot.status === "available" && availableHalfHours >= requiredHalfHours
    ) || canKeepCurrentSchedule || isOriginalSchedule;
    if (selectable) validStarts.add(slot.start_time);
    const suffix = canKeepCurrentSchedule && slot.status !== "available"
      ? " (current booking)"
      : selectable
      ? ""
      : isCurrentStart
        ? " (unavailable for this duration)"
        : ` (${slot.status === "available" ? "insufficient time" : slot.status.replaceAll("_", " ")})`;
    return `<option value="${safeAttr(slot.start_time)}"${selectable ? "" : " disabled"}>${displayTime(slot.start_time)} - ${displayTime(slot.end_time)}${safe(suffix)}</option>`;
  }).join("");
  if (keepsOriginalSchedule && originalBooking.start_time === previous
      && !Array.from(startSelect.options).some((option) => option.value === previous)) {
    startSelect.add(new Option(`${displayTime(previous)} (original start)`, previous));
    validStarts.add(previous);
  }
  const currentStartExists = Array.from(startSelect.options).some((option) => option.value === previous);
  if (previous && !currentStartExists) startSelect.add(new Option("Choose an available start time", ""), 0);
  startSelect.value = currentStartExists ? previous : previous ? "" : [...validStarts][0] || "";
  startSelect.disabled = validStarts.size === 0;
  syncBookingEditSaveState();
}

function syncBookingEditSaveState() {
  const startSelect = bookingEditForm.elements.start_time;
  const saveButton = document.querySelector("#save-booking-button");
  saveButton.disabled = startSelect.disabled || !startSelect.value || Boolean(startSelect.selectedOptions[0]?.disabled);
}

function syncBookingEditPaymentEstimate() {
  const booking = adminBookings.find(
    (item) => item.id === Number(bookingEditForm.elements.booking_id.value),
  );
  if (!booking) return;
  const selectedSpace = studioById(bookingEditForm.elements.space_id.value);
  const studioChanged = Boolean(selectedSpace && selectedSpace.id !== booking.space_id);
  const duration = Number(bookingEditForm.elements.duration_hours.value);
  const extraHours = Math.max(0, duration - booking.duration_hours);
  const rawCharge = (selectedSpace?.hourly_rate || 0) * (studioChanged ? duration : extraHours);
  const baseCharge = Math.floor(rawCharge);
  // Python rounds half-rupee ties to the nearest even rupee.
  const charge = rawCharge - baseCharge === 0.5 ? baseCharge + (baseCharge % 2) : Math.round(rawCharge);
  const amount = studioChanged
    ? charge
    : booking.total_amount + charge;
  const suffix = studioChanged || extraHours ? " (estimate after saving)" : "";
  const amountPaid = booking.amount_paid || 0;
  const balanceDue = Math.max(0, amount - amountPaid);
  const paymentDescription = booking.payment_method
    ? `${paymentFlowLabel(booking.payment_mode)} · ${booking.payment_method.replaceAll("_", " ")}`
    : paymentFlowLabel(booking.payment_mode);
  document.querySelector("#booking-payment-summary").textContent =
    `${paymentDescription} · Total ${currency.format(amount)} · Paid ${currency.format(amountPaid)} · Balance ${currency.format(balanceDue)}${suffix}`;
}

function renderPaymentHistory(booking) {
  const list = document.querySelector("#payment-history-list");
  const transactions = booking.payment_transactions || [];
  if (!transactions.length) {
    list.innerHTML = '<div class="payment-history-list-empty">No payments recorded yet.</div>';
    return;
  }
  list.innerHTML = transactions.map((transaction) => {
    const method = transaction.payment_method?.replaceAll("_", " ") || "Method not recorded";
    const reference = transaction.provider_reference || "No reference";
    const timestamp = new Date(transaction.occurred_at).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
    return `<div class="payment-history-entry">
      <b>${safe(transaction.transaction_type)} · ${safe(currency.format(transaction.amount))}</b>
      <span>${safe(method)}</span>
      <span>${safe(reference)} · ${safe(timestamp)}</span>
    </div>`;
  }).join("");
}

function configureBookingStudioOptions(booking) {
  const studioSelect = bookingEditForm.elements.space_id;
  Array.from(studioSelect.options).forEach((option) => {
    const isCurrentStudio = option.value === booking.space_id;
    const isCubeToArenaUpgrade = booking.space_id === "standard_small" && option.value === "premium_large";
    option.disabled = !isCurrentStudio && !isCubeToArenaUpgrade;
    const studio = studioById(option.value);
    option.textContent = studio?.name || (option.value === "standard_small" ? "Cube" : "Arena");
    if (option.disabled && booking.space_id === "premium_large" && option.value === "standard_small") {
      option.textContent += " (downgrade unavailable)";
    }
  });
}

async function loadBookingEditAvailability(preferredStart = "") {
  const bookingId = bookingEditForm.elements.booking_id.value;
  const spaceId = bookingEditForm.elements.space_id.value;
  const bookingDate = bookingEditForm.elements.booking_date.value;
  if (!bookingId || !spaceId || !bookingDate) return;
  const requestToken = ++bookingEditAvailabilityRequestToken;
  bookingEditAvailabilityRequestController?.abort();
  const controller = new AbortController();
  bookingEditAvailabilityRequestController = controller;
  currentBookingEditDay = null;
  setupBookingEditOptions();
  const query = new URLSearchParams({
    space_id: spaceId,
    booking_date: bookingDate,
    exclude_booking_id: bookingId,
  });
  try {
    const day = await api(`/api/admin/availability?${query}`, { signal: controller.signal });
    if (
      requestToken !== bookingEditAvailabilityRequestToken
      || bookingEditForm.elements.booking_id.value !== bookingId
      || bookingEditForm.elements.space_id.value !== spaceId
      || bookingEditForm.elements.booking_date.value !== bookingDate
    ) return;
    currentBookingEditDay = day;
    setupBookingEditOptions(preferredStart);
  } catch (error) {
    if (error.name === "AbortError" || requestToken !== bookingEditAvailabilityRequestToken) return;
    const message = document.querySelector("#booking-edit-message");
    message.textContent = `Live availability could not be loaded. ${error.message}`;
    message.hidden = false;
  } finally {
    if (requestToken === bookingEditAvailabilityRequestToken) {
      bookingEditAvailabilityRequestController = null;
    }
  }
}

function timeToMinutes(value) {
  const [hours, minutes] = value.split(":").map(Number);
  return (hours * 60) + minutes;
}

function minutesToTime(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function openBookingModal(bookingId) {
  const booking = adminBookings.find((item) => item.id === Number(bookingId));
  if (!booking) return;
  bookingEditForm.reset();
  bookingEditForm.elements.booking_id.value = booking.id;
  bookingEditForm.elements.space_id.value = booking.space_id;
  configureBookingStudioOptions(booking);
  bookingEditForm.elements.booking_date.value = booking.booking_date;
  const bookingSlotEnd = minutesToTime(timeToMinutes(booking.start_time) + 30);
  bookingEditForm.elements.start_time.innerHTML = `<option value="${safeAttr(booking.start_time)}">${displayTime(booking.start_time)} - ${displayTime(bookingSlotEnd)}</option>`;
  bookingEditForm.elements.duration_hours.replaceChildren();
  bookingEditForm.elements.purpose.replaceChildren();
  syncBookingEditDetails(booking);
  bookingEditForm.elements.customer_name.value = booking.customer_name || "";
  bookingEditForm.elements.customer_email.value = booking.customer_email || "";
  window.YNFBookingPhone.fill(bookingEditForm, booking.phone_number);
  bookingEditForm.elements.purpose.value = booking.purpose || "";
  const editable = isOwner() && booking.status === "confirmed";
  bookingEditForm.querySelectorAll(".edit-grid input,.edit-grid select,.edit-grid textarea")
    .forEach((field) => { field.disabled = !editable; });
  document.querySelector("#save-booking-button").hidden = !editable;
  document.querySelector("#cancel-booking-button").hidden = !editable;
  document.querySelector("#booking-payment-status").textContent = readableLabel(booking.payment_status);
  syncBookingEditPaymentEstimate();
  renderPaymentHistory(booking);
  const paymentReference = document.querySelector("#payment-reference");
  paymentReference.value = "";
  paymentReference.disabled = !isOwner();
  const paymentFlow = document.querySelector("#payment-flow");
  paymentFlow.value = paymentFlowLabel(booking.payment_mode);
  const paymentMethod = document.querySelector("#payment-method");
  syncPaymentMethodSelect(
    booking.payment_mode || "pay_at_studio",
    paymentMethod,
    booking.payment_method || "",
  );
  const canReceivePayment = ["pending", "partially_paid"].includes(booking.payment_status);
  paymentMethod.disabled = !isOwner() || !canReceivePayment;
  const paymentAmount = document.querySelector("#payment-amount");
  paymentAmount.value = canReceivePayment ? String(booking.balance_due || "") : "";
  paymentAmount.max = String(booking.balance_due || booking.total_amount || 1);
  paymentAmount.disabled = !isOwner() || !canReceivePayment;
  const paymentAction = document.querySelector("#payment-action-button");
  if (isOwner() && canReceivePayment && ["payment_pending", "confirmed"].includes(booking.status)) {
    paymentAction.hidden = false;
    paymentAction.dataset.status = "paid";
    paymentAction.textContent = "Record payment";
  } else if (isOwner() && booking.payment_status === "refund_due") {
    paymentAction.hidden = false;
    paymentAction.dataset.status = "refunded";
    paymentAction.textContent = "Mark refunded";
    paymentReference.disabled = false;
  } else {
    paymentAction.hidden = true;
    delete paymentAction.dataset.status;
  }
  document.querySelector("#booking-modal-reference").textContent = booking.reference;
  document.querySelector("#booking-edit-message").hidden = true;
  bookingModal.hidden = false;
  if (editable) loadBookingEditAvailability(booking.start_time);
}

async function loadAvailability() {
  const data = new FormData(availabilityFilters);
  const spaceId = data.get("space_id");
  const bookingDate = data.get("booking_date");
  const requestToken = ++availabilityRequestToken;
  availabilityRequestController?.abort();
  const controller = new AbortController();
  availabilityRequestController = controller;
  const query = new URLSearchParams({
    space_id: spaceId,
    booking_date: bookingDate,
  });
  const slots = document.querySelector("#availability-slots");
  closeSlotContextMenu();
  currentAvailabilityDay = null;
  setupHalfHourBlockOptions();
  document.querySelector("#schedule-space").textContent = availabilityFilters.elements.space_id.selectedOptions[0]?.textContent || "Studio";
  document.querySelector("#schedule-date").textContent = "Loading schedule…";
  slots.innerHTML = '<p class="availability-empty">Loading schedule…</p>';
  slots.setAttribute("aria-busy", "true");
  try {
    const day = await api(`/api/admin/availability?${query}`, { signal: controller.signal });
    if (
      requestToken !== availabilityRequestToken
      || availabilityFilters.elements.space_id.value !== spaceId
      || availabilityFilters.elements.booking_date.value !== bookingDate
    ) return;
    document.querySelector("#schedule-space").textContent = day.space_name;
    document.querySelector("#schedule-date").textContent = formatDate(day.booking_date);
    currentAvailabilityDay = day;
    slots.innerHTML = day.slots.map(availabilitySlot).join("");
    setupHalfHourBlockOptions();
  } catch (error) {
    if (error.name === "AbortError" || requestToken !== availabilityRequestToken) return;
    slots.innerHTML = `<p class="availability-empty">${safe(error.message)}</p>`;
    setupHalfHourBlockOptions();
    if (error.status === 401) handleDashboardError(error);
  } finally {
    if (requestToken === availabilityRequestToken) {
      slots.removeAttribute("aria-busy");
      availabilityRequestController = null;
    }
  }
}

function availabilitySlot(slot) {
  let detail = "Open for booking";
  let action = `data-block-start="${safeAttr(slot.start_time)}"`;
  let disabled = "";
  if (slot.status === "booked") detail = `${slot.booking_reference} · ${slot.customer_name || "Confirmed booking"}`;
  if (slot.status === "blocked") {
    detail = slot.reason || "Owner blocked";
    action = `data-unblock="${slot.block_id}" data-slot-start="${safeAttr(slot.start_time)}" data-slot-end="${safeAttr(slot.end_time)}" data-block-details="${safeAttr(slot.details || "")}" aria-haspopup="menu"`;
  }
  if (slot.status === "booked") {
    if (slot.booking_id) {
      action = `data-view-availability-booking="${slot.booking_id}"`;
    } else {
      action = "";
      disabled = "disabled";
    }
  }
  if (slot.status === "past") {
    detail = isOwner()
      ? "Past time available for historical blocking"
      : "Past time · Owner access required to block";
    if (!isOwner()) {
      action = "";
      disabled = "disabled";
    }
  }
  if (slot.status === "unavailable") {
    detail = "Calendar unavailable";
    action = "";
    disabled = "disabled";
  }
  const canBlock = slot.status === "available" || (slot.status === "past" && isOwner());
  const actionLabel = slot.status === "booked" && slot.booking_id
    ? "Click to view booking"
    : canBlock
    ? "Click to block"
    : slot.status === "blocked" ? "Right-click or tap to unblock" : detail;
  const statusLabel = slot.status.replaceAll("_", " ");
  const reasonLabel = slot.status === "blocked" && slot.reason
    ? `<strong class="admin-slot-reason">${safe(slot.reason)}</strong>`
    : "";
  const collaborationLabel = slot.status === "blocked" && slot.collaboration_name
    ? `<small class="admin-slot-collaborator">${safe(slot.collaboration_name)}</small>`
    : "";
  const slotLabel = `${displayTime(slot.start_time)} - ${displayTime(slot.end_time)}`;
  const title = `${slotLabel} · ${detail}`;
  return `<button type="button" class="admin-slot-button ${safeAttr(slot.status)}" ${action} ${disabled} title="${safeAttr(title)}">
    <span>${safe(slotLabel)}</span>
    <small>${safe(statusLabel)}</small>
    ${reasonLabel}
    ${collaborationLabel}
    <em>${safe(actionLabel)}</em>
  </button>`;
}

function setAvailabilityBookingDetail(field, value) {
  document.querySelector(`#availability-detail-${field}`).textContent = value;
}

async function openAvailabilityBookingModal(bookingId) {
  const message = document.querySelector("#availability-booking-modal-message");
  message.hidden = true;
  setAvailabilityBookingDetail("reference", "Loading…");
  ["schedule", "customer", "studio", "purpose", "payment", "status"].forEach((field) => {
    setAvailabilityBookingDetail(field, "—");
  });
  availabilityBookingModal.hidden = false;

  try {
    const booking = await api(`/api/admin/bookings/${bookingId}`);
    const duration = booking.duration_hours
      ? `${booking.duration_hours} hour${booking.duration_hours === 1 ? "" : "s"}`
      : "Duration not available";
    const schedule = booking.booking_date && booking.start_time
      ? `${formatDate(booking.booking_date)} · ${displayTime(booking.start_time)} to ${displayTime(booking.end_time)} · ${duration}`
      : "Not scheduled";
    const customer = [booking.customer_name, booking.phone_number].filter(Boolean).join(" · ") || "Not provided";
    const paymentMethod = booking.payment_method ? readableLabel(booking.payment_method) : "Method not recorded";
    const payment = `${readableLabel(booking.payment_status)} · ${currency.format(booking.amount_paid || 0)} paid of ${currency.format(booking.total_amount || 0)} · ${paymentFlowLabel(booking.payment_mode)} / ${paymentMethod}`;

    setAvailabilityBookingDetail("reference", booking.reference);
    setAvailabilityBookingDetail("schedule", schedule);
    setAvailabilityBookingDetail("customer", customer);
    setAvailabilityBookingDetail("studio", booking.space_name || "Not selected");
    setAvailabilityBookingDetail("purpose", booking.purpose || "Not provided");
    setAvailabilityBookingDetail("payment", payment);
    setAvailabilityBookingDetail("status", readableLabel(booking.status));
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
    setAvailabilityBookingDetail("reference", "Unable to load booking");
    if (error.status === 401) handleDashboardError(error);
  }
}

function closeSlotContextMenu() {
  slotContextMenu.hidden = true;
  contextSlot = null;
}

function openSlotContextMenu(button, clientX = null, clientY = null) {
  contextSlot = {
    blockId: button.dataset.unblock,
    startTime: button.dataset.slotStart,
    endTime: button.dataset.slotEnd,
  };
  document.querySelector("#slot-context-label").textContent =
    `${displayTime(contextSlot.startTime)} - ${displayTime(contextSlot.endTime)} is blocked`;
  const details = document.querySelector("#slot-context-details");
  details.textContent = button.dataset.blockDetails || "";
  details.hidden = !details.textContent;
  slotContextMenu.hidden = false;
  const anchor = button.getBoundingClientRect();
  const desiredLeft = clientX ?? anchor.left;
  const desiredTop = clientY ?? anchor.bottom + 6;
  const menuRect = slotContextMenu.getBoundingClientRect();
  slotContextMenu.style.left = `${Math.max(8, Math.min(desiredLeft, window.innerWidth - menuRect.width - 8))}px`;
  slotContextMenu.style.top = `${Math.max(8, Math.min(desiredTop, window.innerHeight - menuRect.height - 8))}px`;
  unblockSlotAction.focus();
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = document.querySelector("#login-button");
  const data = new FormData(loginForm);
  button.disabled = true;
  button.firstChild.textContent = "Signing in… ";
  try {
    const session = await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ username: data.get("username"), password: data.get("password") }),
    });
    loginForm.reset();
    await showDashboard(session);
  } catch (error) {
    showLogin(error.message);
  } finally {
    button.disabled = false;
    button.firstChild.textContent = "Sign in ";
  }
});

setupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = document.querySelector("#setup-button");
  const data = new FormData(setupForm);
  if (data.get("password") !== data.get("confirm_password")) {
    showSetup("The password confirmation does not match.");
    return;
  }
  button.disabled = true;
  button.firstChild.textContent = "Creating account… ";
  try {
    const session = await api("/api/admin/setup", {
      method: "POST",
      body: JSON.stringify({ username: data.get("username"), password: data.get("password") }),
    });
    setupForm.reset();
    await showDashboard(session);
  } catch (error) {
    showSetup(error.message);
  } finally {
    button.disabled = false;
    button.firstChild.textContent = "Create owner account ";
  }
});

bookingFilters.addEventListener("submit", (event) => {
  event.preventDefault();
  loadBookings();
});
document.querySelector("#add-offline-booking-button").addEventListener("click", openOfflineBookingModal);
document.querySelector(".offline-booking-modal-close").addEventListener("click", () => {
  offlineBookingModal.hidden = true;
});
offlineBookingModal.addEventListener("click", (event) => {
  if (event.target === offlineBookingModal) offlineBookingModal.hidden = true;
});
offlineBookingForm.elements.space_id.addEventListener("change", () => setupOfflineBookingOptions());
offlineBookingForm.elements.start_time.addEventListener("change", () => setupOfflineBookingOptions());
offlineBookingForm.elements.duration_hours.addEventListener("change", () => {
  const studio = studioById(offlineBookingForm.elements.space_id.value);
  if (!studio) return;
  offlineBookingForm.elements.total_amount.value = String(
    Math.round(studio.hourly_rate * Number(offlineBookingForm.elements.duration_hours.value || 0)),
  );
});
offlineBookingForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(offlineBookingForm);
  const button = document.querySelector("#create-offline-booking-button");
  const message = document.querySelector("#offline-booking-message");
  button.disabled = true;
  message.hidden = true;
  try {
    const booking = await api("/api/admin/bookings/offline", {
      method: "POST",
      body: JSON.stringify({
        space_id: data.get("space_id"),
        booking_date: data.get("booking_date"),
        start_time: data.get("start_time"),
        duration_hours: Number(data.get("duration_hours")),
        customer_name: data.get("customer_name"),
        customer_email: data.get("customer_email"),
        phone_number: window.YNFBookingPhone.read(data),
        purpose: data.get("purpose"),
        total_amount: Number(data.get("total_amount")),
        payment_method: data.get("payment_method") || null,
        terms_accepted: data.has("terms_accepted"),
      }),
    });
    offlineBookingModal.hidden = true;
    bookingFilters.elements.space_id.value = booking.space_id;
    bookingFilters.elements.q.value = "";
    bookingFilters.elements.status.value = "";
    bookingFilters.elements.date_from.value = booking.booking_date;
    bookingFilters.elements.date_to.value = booking.booking_date;
    showDashboardMessage(
      "#dashboard-message",
      `${booking.reference} created as a confirmed offline booking. Payment is pending.`,
    );
    await Promise.all([loadDashboardAnalytics(), loadBookings(), loadAvailability()]);
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
  } finally {
    button.disabled = false;
  }
});
bookingColumnsButton.addEventListener("click", () => {
  setBookingColumnsPanel(bookingColumnsPanel.hidden);
});
bookingColumnsPanel.addEventListener("change", (event) => {
  const checkbox = event.target.closest("[data-booking-column-toggle]");
  if (!checkbox || LOCKED_BOOKING_COLUMNS.has(checkbox.value)) return;
  visibleBookingColumns.delete("actions");
  if (checkbox.checked) visibleBookingColumns.add(checkbox.value);
  else visibleBookingColumns.delete(checkbox.value);
  visibleBookingColumns.add("actions");
  saveBookingColumnPreferences();
  applyBookingColumnVisibility();
});
alertBell.addEventListener("click", () => {
  setAlertPanel(alertCenter.hidden);
});
accountMenuButton.addEventListener("click", () => {
  setAccountMenu(accountMenuPanel.hidden);
});
document.querySelectorAll("[data-alert-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    alertFilter = button.dataset.alertFilter;
    document.querySelectorAll("[data-alert-filter]").forEach((tab) => {
      const selected = tab === button;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
    });
    renderAlertList();
  });
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".alert-menu")) setAlertPanel(false);
  if (!event.target.closest(".account-menu")) setAccountMenu(false);
  if (!event.target.closest(".booking-column-menu")) setBookingColumnsPanel(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    setAlertPanel(false);
    setAccountMenu(false);
    setBookingColumnsPanel(false);
    availabilityBookingModal.hidden = true;
    bookingModal.hidden = true;
    offlineBookingModal.hidden = true;
  }
});
desktopAlertsButton.addEventListener("click", async () => {
  if (!("Notification" in window)) return;
  await Notification.requestPermission();
  updateDesktopAlertsButton();
  await loadAlerts();
});
document.querySelector("#read-all-alerts").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api("/api/admin/alerts/read-all", { method: "POST" });
    await loadAlerts();
  } catch (error) {
    handleDashboardError(error);
  } finally {
    button.disabled = false;
  }
});
alertList.addEventListener("click", async (event) => {
  const readButton = event.target.closest("[data-read-alert]");
  if (readButton) {
    readButton.disabled = true;
    try {
      await api(`/api/admin/alerts/${readButton.dataset.readAlert}/read`, { method: "POST" });
      await loadAlerts();
    } catch (error) {
      handleDashboardError(error);
      readButton.disabled = false;
    }
    return;
  }

  const viewButton = event.target.closest("[data-view-alert-booking]");
  if (!viewButton) return;
  viewButton.disabled = true;
  try {
    if (viewButton.dataset.notificationId) {
      await api(`/api/admin/alerts/${viewButton.dataset.notificationId}/read`, { method: "POST" });
    }
    bookingFilters.reset();
    bookingFilters.elements.space_id.value = viewButton.dataset.alertSpace;
    setAlertPanel(false);
    await navigateToAdminSection("bookings");
    openBookingModal(viewButton.dataset.viewAlertBooking);
    await loadAlerts();
  } catch (error) {
    handleDashboardError(error);
    viewButton.disabled = false;
  }
});
document.querySelector("#bookings-body").addEventListener("click", (event) => {
  const button = event.target.closest("[data-booking-id]");
  if (button) openBookingModal(button.dataset.bookingId);
});
document.querySelector("#expired-bookings-body").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-expiration-reminder]");
  if (!button) return;
  const reference = button.dataset.reminderReference;
  if (!window.confirm(`Send the hold-expired reminder for ${reference}?`)) return;
  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = "Sending...";
  try {
    await api(`/api/admin/bookings/${button.dataset.expirationReminder}/expiration-reminder`, {
      method: "POST",
      operationMessage: "Sending customer reminder...",
    });
    button.textContent = "Reminder Sent";
    delete button.dataset.expirationReminder;
    showDashboardMessage(
      "#bookings-overview-message",
      `${reference} expiration reminder sent successfully.`,
    );
  } catch (error) {
    const conflictLabel = error.status === 409
      ? error.message.includes("re-booked")
        ? "Customer Rebooked"
        : error.message.includes("elapsed")
          ? "Session Date Elapsed"
          : error.message.includes("already been sent")
            ? "Reminder Sent"
            : error.message.includes("email address") ? "Email Unavailable" : "Unavailable"
      : null;
    button.disabled = Boolean(conflictLabel);
    button.textContent = conflictLabel || originalLabel;
    if (conflictLabel) delete button.dataset.expirationReminder;
    showDashboardMessage(
      "#bookings-overview-message",
      error.message,
      { autoHide: false, kind: "error" },
    );
    if (error.status === 401) handleDashboardError(error);
  }
});
document.querySelector("#action-centre-body").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action-booking-id]");
  if (!button) return;
  button.disabled = true;
  try {
    bookingFilters.reset();
    bookingFilters.elements.space_id.value = button.dataset.actionSpace;
    bookingFilters.elements.date_from.value = button.dataset.actionDate;
    bookingFilters.elements.date_to.value = button.dataset.actionDate;
    await navigateToAdminSection("bookings");
    openBookingModal(button.dataset.actionBookingId);
  } catch (error) {
    handleDashboardError(error);
    button.disabled = false;
  }
});
document.querySelector(".booking-modal-close").addEventListener("click", () => { bookingModal.hidden = true; });
bookingModal.addEventListener("click", (event) => {
  if (event.target === bookingModal) bookingModal.hidden = true;
});
bookingEditForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (dashboardOperationCount || document.querySelector("#save-booking-button").disabled || !isOwner()) return;
  const data = new FormData(bookingEditForm);
  const bookingId = data.get("booking_id");
  const button = document.querySelector("#save-booking-button");
  const message = document.querySelector("#booking-edit-message");
  button.disabled = true;
  try {
    const booking = await api(`/api/admin/bookings/${bookingId}`, {
      method: "PATCH",
      body: JSON.stringify({
        space_id: data.get("space_id"),
        booking_date: data.get("booking_date"),
        start_time: data.get("start_time"),
        duration_hours: Number(bookingEditForm.elements.duration_hours.value),
        customer_name: data.get("customer_name"),
        customer_email: data.get("customer_email"),
        phone_number: window.YNFBookingPhone.read(data),
        purpose: data.get("purpose"),
      }),
    });
    bookingModal.hidden = true;
    showDashboardMessage("#dashboard-message", `${booking.reference} updated successfully.`);
    await Promise.all([loadDashboardAnalytics(), loadBookings(), loadAvailability()]);
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
  } finally {
    syncBookingEditSaveState();
  }
});
document.querySelector("#cancel-booking-button").addEventListener("click", async () => {
  const bookingId = bookingEditForm.elements.booking_id.value;
  const reference = document.querySelector("#booking-modal-reference").textContent;
  if (!window.confirm(`Cancel ${reference}? The studio time will become available again.`)) return;
  const button = document.querySelector("#cancel-booking-button");
  const message = document.querySelector("#booking-edit-message");
  button.disabled = true;
  try {
    const booking = await api(`/api/admin/bookings/${bookingId}/cancel`, { method: "POST" });
    bookingModal.hidden = true;
    const confirmation = booking.payment_status === "refund_due"
      ? `${booking.reference} cancelled. Its time is available and a refund is now due.`
      : `${booking.reference} cancelled. Its time is available again.`;
    showDashboardMessage("#dashboard-message", confirmation);
    await Promise.all([loadDashboardAnalytics(), loadBookings(), loadAvailability()]);
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
  } finally {
    button.disabled = false;
  }
});
document.querySelector("#payment-action-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const status = button.dataset.status;
  if (!status) return;
  const bookingId = bookingEditForm.elements.booking_id.value;
  const reference = document.querySelector("#payment-reference").value;
  const paymentMethod = document.querySelector("#payment-method").value;
  const paymentAmount = Number(document.querySelector("#payment-amount").value || 0);
  if (status === "paid" && !paymentMethod) {
    const message = document.querySelector("#booking-edit-message");
    message.textContent = "Choose the payment method before marking this booking as paid.";
    message.hidden = false;
    return;
  }
  if (status === "paid" && paymentAmount <= 0) {
    const message = document.querySelector("#booking-edit-message");
    message.textContent = "Enter the payment amount received.";
    message.hidden = false;
    return;
  }
  button.disabled = true;
  try {
    const booking = await api(`/api/admin/bookings/${bookingId}/payment`, {
      method: "POST",
      body: JSON.stringify({
        status,
        provider_reference: reference || null,
        payment_method: paymentMethod || null,
        amount: status === "paid" ? paymentAmount : null,
      }),
    });
    bookingModal.hidden = true;
    showDashboardMessage(
      "#dashboard-message",
      `${booking.reference} payment marked ${readableLabel(booking.payment_status)}.`,
    );
    await Promise.all([loadDashboardAnalytics(), loadBookings()]);
  } catch (error) {
    const message = document.querySelector("#booking-edit-message");
    message.textContent = error.message;
    message.hidden = false;
  } finally {
    button.disabled = false;
  }
});
function openCollaborationDetailsModal(record) {
  if (!record || !isOwner()) return;
  collaborationDetailsForm.elements.block_id.value = record.id;
  collaborationDetailsForm.elements.schedule.value = `${formatDate(record.booking_date)} · ${displayTime(record.start_time)} to ${displayTime(record.end_time)}`;
  collaborationDetailsForm.elements.studio.value = record.space_name;
  collaborationDetailsForm.elements.duration.value = hoursLabel(record.duration_hours);
  collaborationDetailsForm.elements.collaboration_name.value = record.collaborator_name || "";
  window.YNFBookingPhone.fill(collaborationDetailsForm, record.collaborator_phone);
  collaborationDetailsForm.elements.collaboration_email.value = record.collaborator_email || "";
  const savedContact = document.querySelector("#collaboration-legacy-contact");
  savedContact.hidden = !record.collaborator_contact;
  savedContact.querySelector("input").value = record.collaborator_contact || "";
  collaborationDetailsForm.elements.collaboration_details.value = record.collaboration_details || "";
  document.querySelector("#collaboration-modal-message").hidden = true;
  collaborationModal.hidden = false;
  collaborationDetailsForm.elements.collaboration_name.focus();
}

document.querySelector("#collaboration-usage-body").addEventListener("click", (event) => {
  const button = event.target.closest("[data-collaboration-block-id]");
  if (!button) return;
  openCollaborationDetailsModal(collaborationRecords.get(button.dataset.collaborationBlockId));
});

collaborationDetailsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(collaborationDetailsForm);
  const button = document.querySelector("#save-collaboration-button");
  const message = document.querySelector("#collaboration-modal-message");
  button.disabled = true;
  message.hidden = true;
  try {
    await api(`/api/admin/availability/blocks/${data.get("block_id")}/collaboration`, {
      method: "PATCH",
      body: JSON.stringify({
        collaboration_name: data.get("collaboration_name"),
        collaboration_phone: window.YNFBookingPhone.read(data),
        collaboration_email: data.get("collaboration_email")?.trim() || null,
        collaboration_details: data.get("collaboration_details") || null,
      }),
    });
    collaborationModal.hidden = true;
    showDashboardMessage("#unavailability-overview-message", "Collaboration details saved and synced to Google Calendar.");
    await Promise.all([loadCollaborationUsageOverview(), loadUpcomingBlocksOverview(), loadAvailability()]);
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
  } finally {
    button.disabled = false;
  }
});

document.querySelector(".collaboration-modal-close").addEventListener("click", () => {
  collaborationModal.hidden = true;
});
collaborationModal.addEventListener("click", (event) => {
  if (event.target === collaborationModal) collaborationModal.hidden = true;
});

availabilityFilters.addEventListener("submit", (event) => {
  event.preventDefault();
  loadAvailability();
});
availabilityFilters.querySelector('select[name="space_id"]').addEventListener("change", () => {
  setupHalfHourBlockOptions();
  loadAvailability();
});
availabilityFilters.querySelector('input[name="booking_date"]').addEventListener("change", loadAvailability);
availabilityBlockForm.elements.start_time.addEventListener("change", syncBlockDurationOptions);
availabilityBlockForm.elements.reason.addEventListener("change", syncCollaborationBlockFields);
bookingEditForm.elements.space_id.addEventListener("change", () => {
  const booking = adminBookings.find((item) => item.id === Number(bookingEditForm.elements.booking_id.value));
  if (booking) syncBookingEditDetails(booking);
  syncBookingEditPaymentEstimate();
  loadBookingEditAvailability();
});
bookingEditForm.elements.duration_hours.addEventListener("change", () => {
  syncBookingEditPaymentEstimate();
  setupBookingEditOptions();
});
bookingEditForm.elements.booking_date.addEventListener("change", () => loadBookingEditAvailability());
bookingEditForm.elements.start_time.addEventListener("change", syncBookingEditSaveState);
availabilityBlockForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const filters = new FormData(availabilityFilters);
  const block = new FormData(availabilityBlockForm);
  const button = document.querySelector("#block-time-button");
  button.disabled = true;
  try {
    await api("/api/admin/availability/blocks", {
      method: "POST",
      body: JSON.stringify({
        space_id: filters.get("space_id"),
        booking_date: filters.get("booking_date"),
        start_time: block.get("start_time"),
        duration_hours: Number(block.get("duration_hours")),
        reason: block.get("reason") || "Maintenance",
        collaboration_name: block.get("collaboration_name") || null,
        collaboration_phone: window.YNFBookingPhone.read(block),
        collaboration_email: block.get("collaboration_email")?.trim() || null,
        details: block.get("details")?.trim() || "",
      }),
    });
    showDashboardMessage(
      "#availability-message",
      "Studio time blocked. Customer availability has been updated.",
    );
    availabilityBlockForm.elements.reason.value = "Maintenance";
    availabilityBlockForm.elements.details.value = "";
    availabilityBlockForm.elements.collaboration_name.value = "";
    availabilityBlockForm.elements.collaboration_email.value = "";
    window.YNFBookingPhone.fill(availabilityBlockForm, "");
    syncCollaborationBlockFields();
    await loadAvailability();
  } catch (error) {
    showDashboardMessage("#availability-message", error.message, { autoHide: false, kind: "error" });
  } finally {
    syncBlockDurationOptions();
  }
});
document.querySelector("#availability-slots").addEventListener("click", (event) => {
  const bookingButton = event.target.closest("[data-view-availability-booking]");
  if (bookingButton) {
    openAvailabilityBookingModal(bookingButton.dataset.viewAvailabilityBooking);
    return;
  }
  const blockButton = event.target.closest("[data-block-start]");
  if (blockButton) {
    availabilityBlockForm.elements.start_time.value = blockButton.dataset.blockStart;
    syncBlockDurationOptions();
    availabilityBlockForm.elements.reason.focus();
    return;
  }
  const unblockButton = event.target.closest("[data-unblock]");
  if (!unblockButton) return;
  event.stopPropagation();
  openSlotContextMenu(unblockButton);
});
document.querySelector("#availability-slots").addEventListener("contextmenu", (event) => {
  const unblockButton = event.target.closest("[data-unblock]");
  if (!unblockButton) return;
  event.preventDefault();
  event.stopPropagation();
  openSlotContextMenu(unblockButton, event.clientX, event.clientY);
});
unblockSlotAction.addEventListener("click", async () => {
  if (!contextSlot) return;
  const selectedSlot = { ...contextSlot };
  unblockSlotAction.disabled = true;
  try {
    const query = new URLSearchParams({ start_time: selectedSlot.startTime });
    await api(`/api/admin/availability/blocks/${selectedSlot.blockId}/slot?${query}`, { method: "DELETE" });
    closeSlotContextMenu();
    showDashboardMessage(
      "#availability-message",
      `${displayTime(selectedSlot.startTime)} - ${displayTime(selectedSlot.endTime)} reopened for customer bookings.`,
    );
    await loadAvailability();
  } catch (error) {
    showDashboardMessage("#availability-message", error.message, { autoHide: false, kind: "error" });
  } finally {
    unblockSlotAction.disabled = false;
  }
});
document.addEventListener("click", (event) => {
  if (!slotContextMenu.hidden && !event.target.closest("#slot-context-menu")) closeSlotContextMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !slotContextMenu.hidden) closeSlotContextMenu();
});
window.addEventListener("resize", closeSlotContextMenu);
window.addEventListener("scroll", closeSlotContextMenu, true);
bookingFilters.elements.space_id.addEventListener("change", loadBookings);
bookingFilters.elements.status.addEventListener("change", loadBookings);
bookingFilters.querySelectorAll('input[type="date"]').forEach((input) => {
  input.addEventListener("change", loadBookings);
});
staffUserForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(staffUserForm);
  const button = document.querySelector("#add-staff-user-button");
  button.disabled = true;
  try {
    const user = await api("/api/admin/staff-users", {
      method: "POST",
      body: JSON.stringify({ username: data.get("username"), password: data.get("password") }),
    });
    staffUserForm.reset();
    showDashboardMessage("#staff-users-message", `${user.username} can now sign in with staff access.`);
    await loadStaffUsers();
  } catch (error) {
    showDashboardMessage("#staff-users-message", error.message, { autoHide: false, kind: "error" });
    button.disabled = false;
  }
});
announcementSettingsForm.addEventListener("input", renderAnnouncementPreview);
announcementSettingsForm.addEventListener("change", renderAnnouncementPreview);
announcementSettingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = announcementSettingsForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const announcement = await api("/api/admin/announcement", {
      method: "PUT",
      body: JSON.stringify({
        enabled: announcementSettingsForm.elements.enabled.checked,
        category: announcementSettingsForm.elements.category.value,
        message: announcementSettingsForm.elements.message.value,
      }),
    });
    announcementSettingsForm.elements.enabled.checked = announcement.enabled;
    announcementSettingsForm.elements.category.value = announcement.category;
    announcementSettingsForm.elements.message.value = announcement.message;
    renderAnnouncementPreview();
    showDashboardMessage("#announcement-settings-message", "Announcement bar settings saved.");
  } catch (error) {
    showDashboardMessage("#announcement-settings-message", error.message, { autoHide: false, kind: "error" });
    if (error.status === 401) handleDashboardError(error);
  } finally {
    button.disabled = false;
  }
});
staffUsersList.addEventListener("click", async (event) => {
  const card = event.target.closest("[data-staff-user-id]");
  if (!card) return;
  const userId = card.dataset.staffUserId;
  const username = card.querySelector("h3").textContent;
  const resetButton = event.target.closest("[data-reset-staff-password]");
  const deleteButton = event.target.closest("[data-delete-staff-user]");
  if (resetButton) {
    const password = card.querySelector("[data-staff-password]").value;
    if (password.length < 10) {
      showDashboardMessage("#staff-users-message", "The new password must be at least 10 characters.", { autoHide: false, kind: "error" });
      return;
    }
    resetButton.disabled = true;
    try {
      await api(`/api/admin/staff-users/${userId}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      showDashboardMessage("#staff-users-message", `${username}'s password was reset. Existing sessions were signed out.`);
      await loadStaffUsers();
    } catch (error) {
      showDashboardMessage("#staff-users-message", error.message, { autoHide: false, kind: "error" });
      resetButton.disabled = false;
    }
    return;
  }
  if (!deleteButton || !window.confirm(`Remove staff access for ${username}?`)) return;
  deleteButton.disabled = true;
  try {
    await api(`/api/admin/staff-users/${userId}`, { method: "DELETE" });
    showDashboardMessage("#staff-users-message", `${username}'s staff access was removed.`);
    await loadStaffUsers();
  } catch (error) {
    showDashboardMessage("#staff-users-message", error.message, { autoHide: false, kind: "error" });
    deleteButton.disabled = false;
  }
});
document.querySelector("#studio-settings-list").addEventListener("submit", async (event) => {
  const form = event.target.closest(".studio-settings-form");
  if (!form) return;
  event.preventDefault();
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  const message = document.querySelector("#studio-settings-message");
  const listItems = (name) => String(data.get(name) || "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  button.disabled = true;
  try {
    const studio = await api(`/api/admin/studios/${encodeURIComponent(form.dataset.studioId)}`, {
      method: "PUT",
      body: JSON.stringify({
        name: data.get("name"),
        short_description: data.get("short_description"),
        brochure: data.get("brochure"),
        rules: data.get("rules"),
        hourly_rate: Number(data.get("hourly_rate")),
        capacity: Number(data.get("capacity")),
        dimensions: data.get("dimensions"),
        equipment: listItems("equipment"),
        amenities: listItems("amenities"),
        booking_purposes: listItems("booking_purposes"),
        cover_image: data.get("cover_image"),
        opening_time: data.get("opening_time"),
        closing_time: data.get("closing_time"),
        min_duration_hours: Number(data.get("min_duration_hours")),
        max_duration_hours: Number(data.get("max_duration_hours")),
        is_active: data.get("is_active") === "on",
      }),
    });
    showDashboardMessage(
      message,
      `${studio.name} settings saved. Public booking availability has been updated.`,
    );
    window.YNFStudioCache?.clear();
    await loadStudioSettings();
    await Promise.all([loadDashboardAnalytics(), loadBookings(), loadAvailability()]);
  } catch (error) {
    showDashboardMessage(message, error.message, { autoHide: false, kind: "error" });
    if (error.status === 401) handleDashboardError(error);
  } finally {
    button.disabled = false;
  }
});
document.querySelector("#logout-button").addEventListener("click", async () => {
  await api("/api/admin/logout", { method: "POST" }).catch(() => {});
  showLogin();
});
document.querySelector("#change-password-button").addEventListener("click", () => {
  setAccountMenu(false);
  document.querySelector("#change-password-form").reset();
  document.querySelector("#password-message").hidden = true;
  passwordModal.hidden = false;
});
document.querySelector(".password-modal-close").addEventListener("click", () => { passwordModal.hidden = true; });
passwordModal.addEventListener("click", (event) => {
  if (event.target === passwordModal) passwordModal.hidden = true;
});
document.querySelector(".availability-booking-modal-close").addEventListener("click", () => {
  availabilityBookingModal.hidden = true;
});
availabilityBookingModal.addEventListener("click", (event) => {
  if (event.target === availabilityBookingModal) availabilityBookingModal.hidden = true;
});
document.querySelector("#change-password-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const message = document.querySelector("#password-message");
  if (data.get("new_password") !== data.get("confirm_password")) {
    message.textContent = "The new password confirmation does not match.";
    message.hidden = false;
    return;
  }
  const button = document.querySelector("#save-password-button");
  button.disabled = true;
  try {
    await api("/api/admin/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password: data.get("current_password"), new_password: data.get("new_password") }),
    });
    passwordModal.hidden = true;
    showDashboardMessage(
      "#dashboard-message",
      "Password updated. Other signed-in sessions have been invalidated.",
    );
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
  } finally {
    button.disabled = false;
  }
});

function updateCurrentDateTime() {
  document.querySelector("#current-date").textContent = new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).format(new Date());
}

updateCurrentDateTime();
window.setInterval(updateCurrentDateTime, 1000);
availabilityFilters.elements.booking_date.value = localDate();
const bookingWeek = currentWeekRange();
bookingFilters.elements.date_from.value = bookingWeek.from;
bookingFilters.elements.date_to.value = bookingWeek.to;
applyBookingColumnVisibility();
setupHalfHourBlockOptions();
syncCollaborationBlockFields();
setupBookingEditOptions();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !dashboardView.hidden) loadAlerts();
});

api("/api/admin/session")
  .then((session) => session.authenticated ? showDashboard(session) : session.setup_required ? showSetup() : showLogin())
  .catch(() => showLogin("Unable to check the dashboard session."));
