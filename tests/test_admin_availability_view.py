import unittest
from pathlib import Path


class AdminAvailabilityViewTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        project_root = Path(__file__).resolve().parents[1]
        cls.html = (project_root / "app" / "web" / "admin.html").read_text(encoding="utf-8")
        cls.script = (project_root / "app" / "static" / "admin.js").read_text(encoding="utf-8")
        cls.styles = (project_root / "app" / "static" / "admin.css").read_text(encoding="utf-8")

    def test_admin_block_controls_use_half_hour_intervals(self) -> None:
        self.assertIn("<h3>Block Studio</h3>", self.html)
        self.assertNotIn("CLOSE A TIME WINDOW", self.html)
        self.assertNotIn("<h3>Block studio time</h3>", self.html)
        self.assertIn("Minimum block: 30 minutes.", self.html)
        self.assertIn("past, current, or future dates", self.html)
        self.assertNotIn("Minimum block: 2 hours.", self.html)
        self.assertNotIn("availabilityFilters.elements.booking_date.min", self.script)
        self.assertIn('isOwner() ? ["available", "past"] : ["available"]', self.script)
        self.assertIn('slot.status === "past" && isOwner()', self.script)
        self.assertIn('class="admin-slot-reason">${safe(slot.reason)}', self.script)
        self.assertIn(".admin-slot-reason {", self.styles)
        reason_style = self.styles.split(".admin-slot-reason {", 1)[1].split("}", 1)[0]
        self.assertNotIn("text-transform:uppercase", reason_style)
        self.assertIn('availabilityBlockForm.elements.reason.focus()', self.script)
        self.assertIn("const duration = 0.5 + (index / 2);", self.script)
        self.assertIn("30 minutes", self.script)
        self.assertIn(" disabled", self.script)

    def test_admin_block_reason_is_a_fixed_dropdown(self) -> None:
        self.assertIn('<select name="reason" required>', self.html)
        for reason in (
            "Maintenance",
            "Power Shutdown",
            "Technical Issue",
            "Mandatory Holiday",
            "Studio Setup",
            "Collaboration",
        ):
            self.assertIn(f'<option value="{reason}">{reason}</option>', self.html)
        self.assertNotIn('<input name="reason"', self.html)
        self.assertIn('name="details" maxlength="1000" rows="3"', self.html)
        self.assertIn('field.required = isCollaboration', self.script)
        self.assertIn('field.disabled = !isCollaboration', self.script)

    def test_booked_availability_tile_opens_read_only_booking_summary(self) -> None:
        modal = self.html.split('<div id="availability-booking-modal"', 1)[1].split(
            '<div id="booking-modal"', 1
        )[0]
        for label in (
            "REFERENCE",
            "DATE &amp; TIME",
            "CUSTOMER",
            "STUDIO",
            "PURPOSE",
            "PAYMENT",
            "STATUS",
        ):
            self.assertIn(f"<span>{label}</span>", modal)
        self.assertIn('role="dialog"', modal)
        self.assertNotIn("<form", modal)
        self.assertNotIn("<input", modal)
        self.assertIn('data-view-availability-booking="${slot.booking_id}"', self.script)
        self.assertIn("openAvailabilityBookingModal(bookingButton.dataset.viewAvailabilityBooking)", self.script)
        self.assertIn("await api(`/api/admin/bookings/${bookingId}`)", self.script)
        self.assertIn("availabilityBookingModal.hidden = true", self.script)
        self.assertIn(".availability-booking-summary {", self.styles)
        self.assertIn(".admin-slot-button.booked:hover", self.styles)

    def test_dashboard_date_views_open_on_today(self) -> None:
        self.assertIn('<span>FROM</span><input name="date_from" type="date">', self.html)
        self.assertIn('<span>TO</span><input name="date_to" type="date">', self.html)
        self.assertNotIn("<span>FROM DATE</span>", self.html)
        self.assertNotIn("<span>TO DATE</span>", self.html)
        self.assertIn("availabilityFilters.elements.booking_date.value = localDate();", self.script)
        self.assertIn("function currentWeekRange()", self.script)
        self.assertIn("const dayOfWeek = new Date().getDay() || 7;", self.script)
        self.assertIn("from: localDate(mondayOffset)", self.script)
        self.assertIn("to: localDate(mondayOffset + 6)", self.script)
        self.assertIn("bookingFilters.elements.date_from.value = bookingWeek.from;", self.script)
        self.assertIn("bookingFilters.elements.date_to.value = bookingWeek.to;", self.script)
        self.assertNotIn("availabilityFilters.elements.booking_date.value = localDate(1);", self.script)

    def test_booking_table_has_purpose_terms_and_persisted_column_controls(self) -> None:
        self.assertIn('data-table-column="purpose">Purpose', self.html)
        self.assertIn('data-table-column="payment">Payment status', self.html)
        self.assertIn('data-table-column="status">Booking status', self.html)
        self.assertIn('value="payment" data-booking-column-toggle checked><span>Payment status', self.html)
        self.assertIn('value="status" data-booking-column-toggle checked><span>Booking status', self.html)
        self.assertIn('data-table-column="terms" hidden>Terms accepted', self.html)
        self.assertIn('value="reference" data-booking-column-toggle><span>Reference', self.html)
        self.assertIn('value="value" data-booking-column-toggle><span>Amount', self.html)
        self.assertIn('data-table-column="value" hidden>Amount', self.html)
        self.assertNotIn('data-table-column="value" hidden>Value', self.html)
        self.assertNotIn('value="studio" data-booking-column-toggle', self.html)
        self.assertNotIn('data-table-column="studio"', self.html)
        self.assertNotIn('data-table-column="studio"', self.script)
        self.assertIn('value="actions" data-booking-column-toggle checked disabled', self.html)
        self.assertIn('/static/admin.css?v=20261211-5', self.html)
        self.assertIn('/static/admin.js?v=20261211-5', self.html)

    def test_admin_loading_copy_contains_no_encoding_corruption(self) -> None:
        for corrupted_marker in ("â", "Â", "ï¿½", "�"):
            self.assertNotIn(corrupted_marker, self.script)
        self.assertIn('document.querySelector("#unavailability-total").textContent = "..."', self.script)
        self.assertIn("Loading blocked slots...", self.script)
        self.assertIn('BOOKING_COLUMN_STORAGE_KEY = "ynf_admin_booking_columns_v2"', self.script)
        self.assertIn(
            'DEFAULT_BOOKING_COLUMNS = ["schedule", "customer", "purpose", "payment", "status", "actions"]',
            self.script,
        )
        header = self.html.split('<table id="bookings-table">', 1)[1].split("</thead>", 1)[0]
        expected_order = (
            'data-table-column="schedule"',
            'data-table-column="customer"',
            'data-table-column="purpose"',
            'data-table-column="payment"',
            'data-table-column="status"',
            'data-table-column="reference"',
            'data-table-column="terms"',
            'data-table-column="value"',
            'data-table-column="actions"',
        )
        positions = [header.index(column) for column in expected_order]
        self.assertEqual(positions, sorted(positions))
        self.assertIn('const columnOrder = [...visibleOrder, ...hiddenOrder, "actions"]', self.script)
        self.assertIn('data-table-column="purpose" class="booking-purpose-cell"', self.script)
        self.assertIn('data-table-column="terms" hidden>${terms}', self.script)
        self.assertIn('localStorage.setItem(BOOKING_COLUMN_STORAGE_KEY', self.script)
        self.assertIn('safe(booking.phone_number || "Phone not available")', self.script)
        self.assertNotIn('booking.customer_email || booking.phone_number', self.script)
        self.assertIn('.status-paid,.status-confirmed {', self.styles)
        self.assertIn('.status-pending,.status-partially_paid,.status-payment_pending {', self.styles)
        self.assertIn('.status-refund_due,.status-cancelled {', self.styles)
        self.assertIn('.status-refunded,.status-void,.status-expired {', self.styles)
        self.assertIn('safe(readableLabel(booking.payment_status))', self.script)
        self.assertIn('safe(readableLabel(booking.status))', self.script)
        self.assertIn('booking-payment-status").textContent = readableLabel(booking.payment_status)', self.script)

    def test_booking_directory_uses_responsive_contained_layout(self) -> None:
        self.assertIn("@media(max-width:1600px){.bookings-section .filters", self.styles)
        self.assertIn("repeat(3,minmax(0,1fr))", self.styles)
        self.assertIn("@media(max-width:1200px){.bookings-section .filters", self.styles)
        self.assertIn("repeat(2,minmax(0,1fr))", self.styles)
        self.assertIn("grid-template-columns:235px minmax(0,1fr)", self.styles)
        self.assertIn(".table-wrap { width:100%; max-width:100%;", self.styles)

    def test_manage_booking_uses_live_reschedule_availability(self) -> None:
        self.assertIn("exclude_booking_id: bookingId", self.script)
        self.assertIn("loadBookingEditAvailability(booking.start_time)", self.script)
        self.assertIn('bookingEditForm.elements.booking_date.addEventListener("change"', self.script)
        self.assertIn('slot.status === "available" && availableHalfHours >= requiredHalfHours', self.script)
        self.assertIn("insufficient time", self.script)
        self.assertIn("isCurrentStart", self.script)
        self.assertIn('" (current booking)"', self.script)
        self.assertIn("currentStartExists ? previous", self.script)
        self.assertIn("canKeepCurrentSchedule", self.script)
        self.assertIn("syncBookingEditPaymentEstimate", self.script)
        self.assertIn('" (estimate after saving)"', self.script)
        self.assertIn("configureBookingStudioOptions(booking)", self.script)
        self.assertIn('booking.space_id === "standard_small" && option.value === "premium_large"', self.script)
        self.assertIn('" (downgrade unavailable)"', self.script)
        self.assertIn(".booking-modal select option:disabled", self.styles)

    def test_manage_booking_exposes_owner_edit_fields_and_extension_estimate(self) -> None:
        modal = self.html.split('id="booking-edit-form"', 1)[1].split('</form>', 1)[0]
        self.assertIn('<select name="duration_hours"', modal)
        self.assertIn('Duration can only be increased.', modal)
        self.assertIn('name="customer_name" minlength="2" maxlength="120" required', modal)
        self.assertIn('name="phone_country_code" type="tel"', modal)
        self.assertIn('name="phone_number" type="tel" autocomplete="tel-national" maxlength="32" pattern=', modal)
        self.assertIn('<select name="purpose" required>', modal)
        self.assertIn('originalDuration + 0.5', self.script)
        self.assertIn('bookingEditForm.elements.duration_hours.addEventListener("change"', self.script)
        self.assertIn('const editable = isOwner() && booking.status === "confirmed"', self.script)

    def test_admin_can_open_and_submit_offline_booking_modal(self) -> None:
        self.assertIn('id="add-offline-booking-button"', self.html)
        self.assertIn('id="offline-booking-modal"', self.html)
        self.assertIn('id="offline-booking-form"', self.html)
        self.assertIn('name="total_amount" type="number"', self.html)
        self.assertIn('name="payment_method"', self.html)
        self.assertIn('<input value="Pay at studio" readonly>', self.html)
        self.assertNotIn('name="payment_mode"', self.html)
        self.assertIn('name="terms_accepted" type="checkbox" required', self.html)
        self.assertIn('api("/api/admin/bookings/offline"', self.script)
        self.assertIn('payment_method: data.get("payment_method") || null', self.script)
        self.assertNotIn('payment_mode: data.get("payment_mode")', self.script)
        self.assertIn('terms_accepted: data.has("terms_accepted")', self.script)
        self.assertIn("setupOfflineBookingOptions", self.script)
        self.assertIn("function halfHourOptions(selected = \"\", startIndex = 0, endIndex = 48, showRange = false)", self.script)
        self.assertIn("halfHourOptions(previousStart, openingIndex, latestStartIndex + 1, true)", self.script)
        self.assertIn('showRange ? `${displayTime(value)} - ${displayTime(rangeEnd)}`', self.script)
        self.assertNotIn('offlineBookingForm.elements.booking_date.min', self.script)

    def test_studio_duration_settings_include_one_hour(self) -> None:
        self.assertIn("function durationOptions(selected = 1)", self.script)
        self.assertIn("const value = 1 + (index / 2);", self.script)

    def test_manage_booking_has_no_razorpay_payment_qr_controls(self) -> None:
        self.assertNotIn('id="show-payment-qr-button"', self.html)
        self.assertNotIn('id="payment-qr-modal"', self.html)
        self.assertNotIn("/payment-qr", self.script)

    def test_manage_booking_records_payment_method_before_marking_paid(self) -> None:
        self.assertIn('id="payment-flow"', self.html)
        self.assertIn('id="payment-method"', self.html)
        self.assertIn('id="payment-amount"', self.html)
        self.assertIn('id="payment-history-list"', self.html)
        self.assertIn('booking.payment_method || ""', self.script)
        self.assertIn("PAYMENT_METHODS_BY_FLOW", self.script)
        self.assertIn('["pending", "partially_paid"].includes(booking.payment_status)', self.script)
        self.assertIn("renderPaymentHistory(booking)", self.script)
        self.assertIn('paymentFlow.value = paymentFlowLabel(booking.payment_mode)', self.script)
        self.assertIn("Choose the payment method before marking this booking as paid.", self.script)

    def test_staff_access_hides_owner_controls_and_keeps_exports_and_blocks(self) -> None:
        self.assertIn('id="staff-user-form"', self.html)
        self.assertIn('id="staff-users-list"', self.html)
        self.assertIn('class="settings-nav-group" data-owner-only', self.html)
        self.assertIn('id="settings-menu-toggle" class="section-menu-toggle"', self.html)
        self.assertIn('aria-expanded="false" aria-controls="settings-submenu">Settings</button>', self.html)
        self.assertIn('id="settings-submenu" class="section-submenu" aria-label="Settings submenu" hidden', self.html)
        self.assertIn('href="#staff-access">Staff Access</a>', self.html)
        self.assertIn('href="#studio-catalogue">Studio Catalogue</a>', self.html)
        self.assertIn('href="#announcement-bar-settings">Announcement Bar</a>', self.html)
        self.assertNotIn('>i. Staff Access</a>', self.html)
        self.assertNotIn('>ii. Studio Catalogue</a>', self.html)
        self.assertIn('id="staff-access" class="settings-section" data-owner-only', self.html)
        self.assertIn('id="studio-catalogue" class="settings-section" data-owner-only', self.html)
        self.assertIn('id="announcement-bar-settings" class="settings-section" data-owner-only', self.html)
        self.assertIn('id="announcement-settings-form"', self.html)
        self.assertNotIn('id="settings" class="settings-section"', self.html)
        self.assertNotIn('href="#settings">Studio settings</a>', self.html)
        self.assertIn('id="add-offline-booking-button" data-owner-only', self.html)
        self.assertIn('id="booking-export" href="/api/admin/bookings/export.csv"', self.html)
        self.assertIn('id="availability-block-form"', self.html)
        self.assertIn('currentAdminRole = session.role === "owner" ? "owner" : "staff"', self.script)
        self.assertIn('document.querySelectorAll("[data-owner-only]")', self.script)
        self.assertIn('element.dataset.hiddenByRole = "true"', self.script)
        self.assertIn('if (element.dataset.hiddenByRole === "true")', self.script)
        self.assertNotIn('element.hidden = !isOwner()', self.script)
        self.assertIn('SETTINGS_SUBSECTION_IDS = new Set(["staff-access", "studio-catalogue", "announcement-bar-settings"])', self.script)
        self.assertIn('api("/api/admin/announcement")', self.script)
        self.assertIn('method: "PUT"', self.script)
        self.assertIn('allowedSections.find((section) => section.id === sectionId)', self.script)
        self.assertIn('settingsMenuToggle.addEventListener("click"', self.script)
        self.assertIn('submenu.hidden = expanded', self.script)
        self.assertNotIn('scrollIntoView({ block: "start", behavior: "auto" })', self.script)
        self.assertIn('.section-submenu {', self.styles)
        self.assertIn('.section-menu-toggle[aria-expanded="true"]::after', self.styles)
        mobile_settings = self.styles.split('@media(max-width:1000px){\n  .admin-shell aside nav {', 1)[1].split("\n}", 1)[0]
        self.assertIn("flex-wrap:wrap", mobile_settings)
        self.assertIn(".section-submenu { position:absolute", mobile_settings)
        self.assertIn("display:grid", mobile_settings)
        self.assertNotIn(".section-submenu{display:flex", mobile_settings)
        phone_settings = self.styles.split('@media(max-width:620px){\n  .admin-shell aside nav {', 1)[1].split("\n}", 1)[0]
        self.assertIn("grid-template-columns:repeat(2,minmax(0,1fr))", phone_settings)
        self.assertIn(".section-submenu,.overview-nav-group .section-submenu { position:static", phone_settings)
        self.assertIn("width:100%", phone_settings)
        self.assertIn("box-shadow:none", phone_settings)
        self.assertIn('const editable = isOwner() && booking.status === "confirmed";', self.script)

    def test_overview_has_separate_funds_bookings_and_unavailability_pages(self) -> None:
        self.assertIn('id="overview-menu-toggle" class="section-menu-toggle"', self.html)
        self.assertIn('id="overview-submenu" class="section-submenu"', self.html)
        self.assertIn('href="#funds">Funds</a>', self.html)
        self.assertIn('href="#overview-bookings">Bookings</a>', self.html)
        self.assertIn('href="#customers">Customers</a>', self.html)
        self.assertIn('href="#unavailability">Unavailability</a>', self.html)
        self.assertIn('id="funds" class="overview-section analytics-section"', self.html)
        self.assertIn('id="overview-bookings" class="overview-section analytics-section"', self.html)
        self.assertIn('id="customers" class="overview-section analytics-section"', self.html)
        self.assertIn('id="unavailability" class="overview-section analytics-section"', self.html)
        self.assertNotIn('id="overview" class="overview-section"', self.html)
        self.assertIn('name="space_id"><option value="">All Spaces</option>', self.html)
        self.assertIn('<p class="funds-summary-label">OVERALL SUMMARY</p>', self.html)
        self.assertIn('id="funds-month-chart"', self.html)
        self.assertIn('id="funds-year-chart"', self.html)
        self.assertIn('id="funds-cashflow-chart"', self.html)
        self.assertIn('id="funds-ageing-cards"', self.html)
        self.assertIn('id="funds-outstanding-table"', self.html)
        self.assertIn('id="funds-outstanding-body"', self.html)
        self.assertIn('name="month" type="month" required', self.html)
        self.assertIn('name="year" type="number"', self.html)
        self.assertNotIn('id="bookings-day-picker"', self.html)
        self.assertIn('id="bookings-upcoming-from" type="date" required', self.html)
        self.assertIn('id="bookings-upcoming-to" type="date" required', self.html)
        self.assertIn('id="bookings-utilisation-month" type="month" required', self.html)
        self.assertIn('id="bookings-utilisation-year" type="number"', self.html)
        self.assertIn('id="bookings-purpose-month" type="month" required', self.html)
        self.assertIn('id="bookings-purpose-year" type="number"', self.html)
        self.assertIn('id="bookings-demand-month" type="month" required', self.html)
        self.assertIn('id="bookings-conversion-month" type="month" required', self.html)
        self.assertIn('id="bookings-capacity-month" type="month" required', self.html)
        self.assertIn('id="customers-month" type="month" required', self.html)
        self.assertIn('name="cashflow_year" type="number"', self.html)
        self.assertIn('name="trend_year" type="number"', self.html)
        self.assertIn('name="studio_month" type="month" required', self.html)
        bookings_filters = self.html.split('id="bookings-overview-filters"', 1)[1].split("</form>", 1)[0]
        self.assertIn('<span>STUDIO SPACE</span><select name="space_id"><option value="">All Spaces</option>', bookings_filters)
        bookings_section = self.html.split('id="overview-bookings"', 1)[1].split('id="unavailability"', 1)[0]
        self.assertLess(bookings_section.index('id="bookings-overview-filters"'), bookings_section.index('id="action-centre-table"'))
        self.assertIn('id="bookings-summary-total"', bookings_section)
        self.assertIn('id="bookings-summary-confirmed"', bookings_section)
        self.assertIn('id="bookings-summary-cancelled"', bookings_section)
        self.assertIn('id="bookings-summary-expired"', bookings_section)
        self.assertIn('id="expired-bookings-table"', bookings_section)
        self.assertIn('id="expired-bookings-body"', bookings_section)
        self.assertIn('<th>Payment Status</th><th>Actions</th>', bookings_section)
        self.assertIn('id="upcoming-bookings-table"', bookings_section)
        self.assertIn('id="year-studio-utilisation-chart"', bookings_section)
        self.assertIn('id="purpose-month-chart"', bookings_section)
        self.assertIn('id="purpose-year-chart"', bookings_section)
        self.assertIn('id="booking-conversion-chart"', bookings_section)
        self.assertIn('id="studio-capacity-chart"', bookings_section)
        self.assertNotIn('id="overview-bookings-table"', self.html)
        self.assertNotIn('id="overview-booking-count"', self.html)
        self.assertNotIn('id="bookings-day-picker"', self.html)
        self.assertIn('id="studio-utilisation-chart"', self.html)
        self.assertIn('id="action-centre-table"', self.html)
        self.assertIn('id="action-centre-body"', self.html)
        self.assertIn('id="booking-demand"', self.html)
        self.assertIn('>BOOKING DEMAND</p>', self.html)
        self.assertNotIn('UTILISATION HEATMAP', self.html)
        self.assertIn('class="section-heading bookings-overview-heading"', self.html)
        self.assertIn('class="bookings-overview-content"', self.html)
        self.assertNotIn('class="bookings-daily-grid"', self.html)
        self.assertIn('class="bookings-utilisation-grid bookings-balanced-grid"', self.html)
        self.assertIn('class="stats analytics-stats funds-summary-stats unavailability-summary-stats"', self.html)
        self.assertIn('id="unavailability-total"', self.html)
        self.assertIn('id="upcoming-blocks-table"', self.html)
        self.assertIn('id="upcoming-blocks-body"', self.html)
        self.assertNotIn('id="upcoming-blocks-table-title"', self.html)
        self.assertNotIn('upcoming-blocks-table-title', self.script)
        self.assertIn('<th>Date &amp; Time</th><th>Studio</th><th>Reason</th><th>Used By</th><th>Duration</th>', self.html)
        self.assertIn('id="collaboration-usage-table"', self.html)
        self.assertIn('name="collaboration_period"', self.html)
        self.assertIn('id="collaboration-modal"', self.html)
        self.assertIn('/api/admin/overview/unavailability/collaborations?${query}', self.script)
        self.assertIn('/availability/blocks/${data.get("block_id")}/collaboration', self.script)
        self.assertIn('<span>FROM</span><input name="date_from" type="date" required>', self.html)
        self.assertIn('<span>TO</span><input name="date_to" type="date" required>', self.html)
        self.assertIn('id="unavailability-month-chart"', self.html)
        self.assertIn('id="unavailability-year-chart"', self.html)
        self.assertIn('id="unavailability-month-title"', self.html)
        self.assertIn('id="unavailability-year-title"', self.html)
        self.assertIn('id="unavailability-trend-chart"', self.html)
        self.assertIn('id="unavailability-studio-chart"', self.html)
        self.assertIn('/api/admin/overview/funds?${query}', self.script)
        self.assertIn('/api/admin/overview/funds/month?${query}', self.script)
        self.assertIn('/api/admin/overview/funds/year?${query}', self.script)
        self.assertIn('/api/admin/overview/funds/cashflow?${query}', self.script)
        self.assertIn('month_estimated_amount: overview.estimated_amount', self.script)
        self.assertIn('renderFundsYearChart(overview.collections)', self.script)
        self.assertIn('renderFundsCashflowChart(overview.cashflow)', self.script)
        self.assertIn('renderPaymentAgeing(overview.outstanding_ageing)', self.script)
        self.assertIn('renderOutstandingBookings(overview.outstanding_bookings)', self.script)
        self.assertIn(': Estimated ${currency.format(item.estimated_amount)}; Collected ${currency.format(collected)}; Pending ${currency.format(item.pending_amount)}`', self.script)
        self.assertIn('class="pending" style="height:${pendingHeight}%;bottom:${collectedHeight}%"', self.script)
        self.assertIn('<span><i class="collected"></i>Collected</span>', self.script)
        self.assertIn('<span><i class="pending"></i>Pending</span>', self.script)
        self.assertIn('fundsOverviewFilters.elements.space_id.addEventListener("change", () => loadFundsOverview())', self.script)
        self.assertIn('fundsOverviewFilters.elements.month.addEventListener("change", () => loadFundsMonthOverview())', self.script)
        self.assertIn('fundsOverviewFilters.elements.year.addEventListener("change", () => loadFundsYearOverview())', self.script)
        self.assertIn('fundsOverviewFilters.elements.cashflow_year.addEventListener("change", () => loadFundsCashflowOverview())', self.script)
        self.assertIn('/api/admin/overview/bookings?${query}', self.script)
        self.assertNotIn('/api/admin/overview/bookings/day?${query}', self.script)
        self.assertIn('/api/admin/overview/bookings/upcoming?${query}', self.script)
        self.assertIn('/api/admin/overview/bookings/utilization?${query}', self.script)
        self.assertIn('/api/admin/overview/bookings/utilization/year?${query}', self.script)
        self.assertIn('/api/admin/overview/bookings/purposes/month?${query}', self.script)
        self.assertIn('/api/admin/overview/bookings/purposes/year?${query}', self.script)
        self.assertIn('/api/admin/overview/bookings/demand?${query}', self.script)
        self.assertIn('/api/admin/overview/bookings/conversion?${query}', self.script)
        self.assertIn('/api/admin/overview/bookings/capacity?${query}', self.script)
        self.assertIn('/api/admin/overview/customers?${query}', self.script)
        self.assertIn('/api/admin/overview/customers/month?${query}', self.script)
        self.assertIn('query.set("space_id", bookingsOverviewFilters.elements.space_id.value)', self.script)
        self.assertIn('const bookingsOverviewSpaceSelect = bookingsOverviewFilters.elements.space_id', self.script)
        self.assertIn('renderActionCentre(overview.action_items)', self.script)
        self.assertIn('renderExpiredBookings(overview.expired_bookings)', self.script)
        self.assertIn('overview.summary_expired_bookings', self.script)
        self.assertIn('data-expiration-reminder=', self.script)
        self.assertIn('/expiration-reminder`', self.script)
        self.assertIn('Session Date Elapsed', self.script)
        self.assertIn('renderUtilizationChart("#studio-utilisation-chart", overview.studios)', self.script)
        self.assertIn('renderUtilizationChart("#year-studio-utilisation-chart", overview.studios)', self.script)
        self.assertIn('renderPurposeUtilization("#purpose-month-chart", overview.purposes', self.script)
        self.assertIn('renderPurposeUtilization("#purpose-year-chart", overview.purposes', self.script)
        self.assertIn('renderUpcomingBookings(overview.bookings)', self.script)
        self.assertIn('renderBookingDemand(overview)', self.script)
        self.assertIn('BUSIEST DAYS', self.script)
        self.assertIn('BUSIEST TIME OF DAY', self.script)
        self.assertIn('TOP START TIMES', self.script)
        self.assertNotIn('renderUtilizationHeatmap', self.script)
        self.assertIn('bookingsOverviewFilters.elements.space_id.addEventListener("change", () => loadBookingsOverview())', self.script)
        self.assertIn('bookingsUpcomingFrom.addEventListener("change", () => loadBookingsUpcomingOverview())', self.script)
        self.assertIn('bookingsUpcomingTo.addEventListener("change", () => loadBookingsUpcomingOverview())', self.script)
        self.assertNotIn('loadBookingsDayOverview', self.script)
        self.assertIn('bookingsUtilisationMonth.addEventListener("change", () => loadBookingsUtilisationOverview())', self.script)
        self.assertIn('bookingsUtilisationYear.addEventListener("change", () => loadBookingsYearUtilisationOverview())', self.script)
        self.assertIn('bookingsPurposeMonth.addEventListener("change", () => loadBookingsPurposeMonthOverview())', self.script)
        self.assertIn('bookingsPurposeYear.addEventListener("change", () => loadBookingsPurposeYearOverview())', self.script)
        self.assertIn('bookingsDemandMonth.addEventListener("change", () => loadBookingsDemandOverview())', self.script)
        self.assertIn('bookingsConversionMonth.addEventListener("change", () => loadBookingsConversionOverview())', self.script)
        self.assertIn('bookingsCapacityMonth.addEventListener("change", () => loadBookingsCapacityOverview())', self.script)
        self.assertIn('customersOverviewFilters.elements.space_id.addEventListener("change", () => loadCustomersOverview())', self.script)
        self.assertIn('customersMonth.addEventListener("change", () => loadCustomersMonthOverview())', self.script)
        self.assertIn('data-action-booking-id=', self.script)
        self.assertIn('/api/admin/overview/unavailability?${query}', self.script)
        self.assertIn('/api/admin/overview/unavailability/upcoming?${query}', self.script)
        self.assertIn('/api/admin/overview/unavailability/month?${query}', self.script)
        self.assertIn('/api/admin/overview/unavailability/year?${query}', self.script)
        self.assertIn('/api/admin/overview/unavailability/trend?${query}', self.script)
        self.assertIn('/api/admin/overview/unavailability/studios?${query}', self.script)
        self.assertIn('unavailabilityOverviewFilters.elements.space_id.addEventListener("change", () => loadUnavailabilityOverview())', self.script)
        self.assertIn('unavailabilityOverviewFilters.elements.month.addEventListener("change", () => loadUnavailabilityMonthOverview())', self.script)
        self.assertIn('unavailabilityOverviewFilters.elements.year.addEventListener("change", () => loadUnavailabilityYearOverview())', self.script)
        self.assertIn('unavailabilityOverviewFilters.elements.trend_year.addEventListener("change", () => loadUnavailabilityTrendOverview())', self.script)
        self.assertIn('unavailabilityOverviewFilters.elements.studio_month.addEventListener("change", () => loadUnavailabilityStudioOverview())', self.script)
        self.assertIn('overview.summary_total_blocked_hours', self.script)
        self.assertIn('renderUpcomingBlocks(overview.blocks)', self.script)
        self.assertIn('unavailabilityOverviewFilters.elements.date_from.value = currentWeek.from', self.script)
        self.assertIn('unavailabilityOverviewFilters.elements.date_to.value = currentWeek.to', self.script)
        self.assertIn('renderUnavailabilityChart("#unavailability-month-chart", overview.reasons', self.script)
        self.assertIn('renderUnavailabilityChart("#unavailability-year-chart", overview.reasons', self.script)
        self.assertIn('renderUnavailabilityTrend(overview.months)', self.script)
        self.assertIn('renderUnavailabilityStudioComparison(overview.studios)', self.script)
        self.assertIn('OVERVIEW_SUBSECTION_IDS = new Set(["funds", "overview-bookings", "customers", "unavailability"])', self.script)
        self.assertIn('navigateToAdminSection("funds")', self.script)
        self.assertIn('.analytics-bars {', self.styles)
        self.assertIn('.analytics-bar-track i {', self.styles)
        self.assertIn('.funds-donut {', self.styles)
        self.assertIn('.funds-year-bars {', self.styles)
        self.assertIn('.cashflow-bars,.blocked-trend-bars {', self.styles)
        self.assertIn('.outstanding-bookings-table-wrap table {', self.styles)
        self.assertIn('.payment-ageing-cards {', self.styles)
        self.assertIn('.action-centre-table-wrap table {', self.styles)
        self.assertIn('.booking-demand-grid {', self.styles)
        self.assertIn('.demand-track {', self.styles)
        self.assertIn('.popular-slots {', self.styles)
        self.assertNotIn('.heatmap-table {', self.styles)
        self.assertIn('.booking-conversion-chart,.studio-capacity-chart {', self.styles)
        self.assertIn('.customer-ranking-grid {', self.styles)
        self.assertIn('.bookings-overview-content { display:grid; gap:18px;', self.styles)
        self.assertNotIn('.bookings-daily-grid { display:grid;', self.styles)
        self.assertIn('.bookings-utilisation-grid { display:grid;', self.styles)
        self.assertIn('.bookings-balanced-grid { grid-template-columns:repeat(2,minmax(0,1fr));', self.styles)
        self.assertIn('.expired-bookings-table-wrap table { min-width:1180px;', self.styles)
        self.assertIn('.unavailability-studio-chart {', self.styles)
        self.assertIn('.funds-year-track i.pending { background:#d8a034; }', self.styles)
        self.assertIn('.funds-year-chart > .analytics-empty { position:absolute; top:50%', self.styles)
        self.assertIn('.unavailability-summary-stats { grid-template-columns:1fr; }', self.styles)
        self.assertIn('class="unavailability-reason-chart"', self.html)
        self.assertNotIn('class="analytics-bars unavailability-reason-chart"', self.html)
        self.assertIn('.unavailability-reason-chart { display:grid; min-height:310px;', self.styles)
        self.assertIn('.unavailability-pie {', self.styles)
        self.assertIn('.unavailability-pie-legend {', self.styles)
        self.assertIn('background:conic-gradient(${slices.map((item) => item.gradient).join(",")})', self.script)
        self.assertIn('percent: percentage(blockedHours, total)', self.script)
        self.assertNotIn('analytics-bar unavailability-bar', self.script)
        self.assertIn('.upcoming-blocks-date-filters { display:flex; gap:12px; }', self.styles)

    def test_each_dashboard_page_refreshes_when_opened(self) -> None:
        self.assertIn('function refreshAdminSection(sectionId, { studioSettingsLoaded = false } = {})', self.script)
        expected_loaders = {
            "funds": "loadFundsOverview()",
            "overview-bookings": "loadBookingsOverview()",
            "unavailability": "loadUnavailabilityOverview()",
            "bookings": "loadBookings()",
            "availability": "loadAvailability()",
            "staff-access": "loadStaffUsers()",
            "studio-catalogue": "loadStudioSettings()",
            "announcement-bar-settings": "loadAnnouncementSettings()",
        }
        for section_id, loader in expected_loaders.items():
            self.assertIn(f'sectionId === "{section_id}"', self.script)
            self.assertIn(loader, self.script)
        self.assertGreaterEqual(self.script.count("refreshAdminSection(activeSection)"), 2)
        self.assertIn('body.innerHTML = bookingEmptyRow("Loading bookings…")', self.script)
        self.assertIn('Loading utilisation…', self.script)

    def test_booking_and_customer_overviews_stack_cleanly_on_mobile(self) -> None:
        mobile = self.styles.split(
            "/* Mobile overview pages use stacked records instead of desktop-width tables. */",
            1,
        )[1]
        self.assertIn("@media(max-width:700px)", mobile)
        self.assertIn(".bookings-summary-stats,\n  .customer-summary-stats { grid-template-columns:minmax(0,1fr); }", mobile)
        self.assertIn(".customers-overview-content .analytics-table-wrap thead { display:none; }", mobile)
        self.assertIn(".customers-overview-content .analytics-table-wrap tbody { display:grid; gap:12px; }", mobile)
        self.assertIn('content:"Payment Status"', mobile)
        self.assertIn('content:"Booking Amount"', mobile)
        self.assertIn(".customer-month-stats { grid-template-columns:minmax(0,1fr); }", mobile)
        self.assertIn(".booking-demand-grid { grid-template-columns:minmax(0,1fr); }", mobile)
        self.assertIn("white-space:normal", mobile)

    def test_dashboard_mutations_block_page_navigation(self) -> None:
        self.assertIn('id="dashboard-operation-loader"', self.html)
        self.assertIn('Dashboard navigation is temporarily disabled.', self.html)
        self.assertIn('function beginDashboardOperation(message = "Saving changes…")', self.script)
        self.assertIn('!["GET", "HEAD"].includes(method)', self.script)
        self.assertIn('if (blocksDashboard) beginDashboardOperation(operationMessage)', self.script)
        self.assertIn('if (blocksDashboard) endDashboardOperation()', self.script)
        self.assertIn('if (dashboardOperationCount) return Promise.resolve();', self.script)
        self.assertIn('window.history.replaceState(null, "", `#${currentSection}`)', self.script)
        self.assertIn('.dashboard-operation-loader { position:fixed; z-index:100;', self.styles)

    def test_manage_booking_allows_historical_studio_correction(self) -> None:
        self.assertNotIn('bookingEditForm.elements.booking_date.min', self.script)
        self.assertIn('currentInterval.every((candidate) => ["available", "past"].includes(candidate.status))', self.script)
        self.assertIn('originalBooking.booking_date === selectedDate', self.script)
        self.assertIn('originalBooking.start_time === slot.start_time', self.script)

    def test_blocked_tiles_expose_single_slot_unblock_menu(self) -> None:
        self.assertIn('id="slot-context-menu"', self.html)
        self.assertIn('addEventListener("contextmenu"', self.script)
        self.assertIn("/slot?${query}", self.script)
        self.assertIn("Right-click or tap to unblock", self.script)
        self.assertIn("text-decoration:line-through", self.styles)


if __name__ == "__main__":
    unittest.main()
