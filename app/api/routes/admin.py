import csv
import json
from math import ceil
from io import StringIO
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Response, status
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from app.core.booking_rules import BOOKING_DURATION_INCREMENT_HOURS, CURRENT_TERMS_VERSION
from app.core.config import settings
from app.core.database import get_db
from app.core.phone_numbers import normalize_booking_phone
from app.models.availability import AvailabilityBlock
from app.models.announcement import AnnouncementSetting
from app.models.admin import AdminUser
from app.models.booking import Booking, BookingState, PaymentMode, utc_now
from app.models.notification import AdminNotification
from app.models.payment import (
    PaymentRecord,
    PaymentStatus,
    PaymentTransaction,
    PaymentTransactionType,
)
from app.models.studio import StudioPurposeOption, StudioSetting
from app.schemas.admin import (
    ADMIN_PAYMENT_METHODS_BY_MODE,
    AdminBookingResponse,
    AdminOfflineBookingCreate,
    AdminBookingUpdate,
    AdminAvailabilityBlockCreate,
    AdminAvailabilityBlockResponse,
    AdminAvailabilitySlotResponse,
    AdminCollaborationDetailsUpdate,
    AdminCollaborationUsageResponse,
    AdminDayAvailabilityResponse,
    AdminChangePasswordRequest,
    AdminLoginRequest,
    AdminAlertItem,
    AdminAlertsResponse,
    AdminBookingsDayResponse,
    AdminBookingsCapacityResponse,
    AdminBookingConversionResponse,
    AdminBookingsDemandResponse,
    AdminBookingsOverviewResponse,
    AdminBookingsPurposeMonthResponse,
    AdminBookingsPurposeYearResponse,
    AdminBookingsUpcomingResponse,
    AdminBookingsUtilizationResponse,
    AdminBookingsYearUtilizationResponse,
    AdminCustomersMonthResponse,
    AdminCustomersOverviewResponse,
    AdminFundsCashflowResponse,
    AdminFundsMonthResponse,
    AdminFundsOverviewResponse,
    AdminFundsYearResponse,
    AdminExpirationReminderResponse,
    AdminOverviewResponse,
    AdminUnavailabilityMonthResponse,
    AdminUnavailabilityOverviewResponse,
    AdminUnavailabilityStudioResponse,
    AdminUnavailabilityTrendResponse,
    AdminUnavailabilityYearResponse,
    AdminUpcomingBlocksResponse,
    AdminPaymentUpdate,
    AdminSessionResponse,
    AdminSetupRequest,
    AdminStaffPasswordReset,
    AdminStaffUserCreate,
    AdminStaffUserResponse,
    AdminStudioResponse,
    AdminStudioUpdate,
)
from app.schemas.booking import AvailabilityRequest
from app.schemas.announcement import AnnouncementResponse, AnnouncementUpdate
from app.services.admin_auth import (
    create_admin_session,
    hash_admin_password,
    read_admin_session,
    verify_admin_password,
)
from app.services.availability_service import interval_for, intervals_overlap, overlapping_block, overlapping_booking
from app.services.booking_service import BookingApplicationService, BookingUnavailableError
from app.services.payment_service import PaymentLifecycleError, PaymentService
from app.services.spaces import get_space_by_id, invalidate_public_space_cache, list_spaces, seed_studio_settings

router = APIRouter(prefix="/api/admin", tags=["Admin"])
SESSION_COOKIE = "ynf_admin_session"
OWNER_ROLE = "owner"
STAFF_ROLE = "staff"
MAX_STAFF_USERS = 2


def require_admin(
    session_token: str | None = Cookie(default=None, alias=SESSION_COOKIE),
    db: Session = Depends(get_db),
) -> AdminUser:
    user = _session_user(session_token, db)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Admin sign-in required.")
    return user


def require_owner(user: AdminUser = Depends(require_admin)) -> AdminUser:
    if user.role != OWNER_ROLE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Owner access is required for this action.",
        )
    return user


@router.get(
    "/announcement",
    response_model=AnnouncementResponse,
    dependencies=[Depends(require_owner)],
)
def admin_announcement(db: Session = Depends(get_db)) -> AnnouncementResponse:
    announcement = db.get(AnnouncementSetting, 1)
    if announcement is None:
        return AnnouncementResponse(enabled=False, category="news", message="")
    return AnnouncementResponse(
        enabled=announcement.is_enabled,
        category=announcement.category,
        message=announcement.message,
    )


@router.put(
    "/announcement",
    response_model=AnnouncementResponse,
    dependencies=[Depends(require_owner)],
)
def admin_update_announcement(
    payload: AnnouncementUpdate,
    db: Session = Depends(get_db),
) -> AnnouncementResponse:
    announcement = db.get(AnnouncementSetting, 1)
    if announcement is None:
        announcement = AnnouncementSetting(id=1)
        db.add(announcement)
    announcement.is_enabled = payload.enabled
    announcement.category = payload.category
    announcement.message = payload.message
    db.commit()
    db.refresh(announcement)
    return AnnouncementResponse(
        enabled=announcement.is_enabled,
        category=announcement.category,
        message=announcement.message,
    )


@router.post("/setup", response_model=AdminSessionResponse, status_code=status.HTTP_201_CREATED)
def admin_setup(
    payload: AdminSetupRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> AdminSessionResponse:
    if db.scalar(select(AdminUser.id).limit(1)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="The owner account is already configured.")
    salt, password_hash = hash_admin_password(payload.password)
    user = AdminUser(
        username=payload.username.strip(),
        password_salt=salt,
        password_hash=password_hash,
        role=OWNER_ROLE,
        session_version=1,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    _set_session_cookie(response, user)
    return AdminSessionResponse(
        authenticated=True,
        username=user.username,
        role=user.role,
        setup_required=False,
    )


@router.post("/login", response_model=AdminSessionResponse)
def admin_login(
    payload: AdminLoginRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> AdminSessionResponse:
    user = db.scalar(select(AdminUser).where(AdminUser.username == payload.username.strip()))
    if user is None or not verify_admin_password(payload.password, user.password_salt, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password.")
    _set_session_cookie(response, user)
    return AdminSessionResponse(authenticated=True, username=user.username, role=user.role)


@router.post("/logout", response_model=AdminSessionResponse)
def admin_logout(response: Response) -> AdminSessionResponse:
    response.delete_cookie(SESSION_COOKIE, path="/")
    return AdminSessionResponse(authenticated=False)


@router.get("/session", response_model=AdminSessionResponse)
def admin_session(
    session_token: str | None = Cookie(default=None, alias=SESSION_COOKIE),
    db: Session = Depends(get_db),
) -> AdminSessionResponse:
    setup_required = db.scalar(select(AdminUser.id).limit(1)) is None
    user = _session_user(session_token, db)
    return AdminSessionResponse(
        authenticated=user is not None,
        username=user.username if user else None,
        role=user.role if user else None,
        setup_required=setup_required,
    )


@router.post("/change-password", response_model=AdminSessionResponse)
def admin_change_password(
    payload: AdminChangePasswordRequest,
    response: Response,
    user: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminSessionResponse:
    if not verify_admin_password(payload.current_password, user.password_salt, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect.")
    if verify_admin_password(payload.new_password, user.password_salt, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose a different new password.")
    salt, password_hash = hash_admin_password(payload.new_password)
    user.password_salt = salt
    user.password_hash = password_hash
    user.session_version += 1
    db.commit()
    db.refresh(user)
    _set_session_cookie(response, user)
    return AdminSessionResponse(authenticated=True, username=user.username, role=user.role)


@router.get("/staff-users", response_model=list[AdminStaffUserResponse])
def admin_staff_users(
    _owner: AdminUser = Depends(require_owner),
    db: Session = Depends(get_db),
) -> list[AdminStaffUserResponse]:
    users = db.scalars(
        select(AdminUser).where(AdminUser.role == STAFF_ROLE).order_by(AdminUser.created_at, AdminUser.id)
    )
    return [_serialize_staff_user(user) for user in users]


@router.post(
    "/staff-users",
    response_model=AdminStaffUserResponse,
    status_code=status.HTTP_201_CREATED,
)
def admin_create_staff_user(
    payload: AdminStaffUserCreate,
    _owner: AdminUser = Depends(require_owner),
    db: Session = Depends(get_db),
) -> AdminStaffUserResponse:
    username = payload.username.strip()
    # Serialize staff creation per owner so concurrent requests cannot exceed the two-user limit.
    db.execute(select(AdminUser.id).where(AdminUser.id == _owner.id).with_for_update())
    existing = db.scalar(select(AdminUser).where(func.lower(AdminUser.username) == username.lower()))
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="That username is already in use.")
    staff_count = db.scalar(
        select(func.count()).select_from(AdminUser).where(AdminUser.role == STAFF_ROLE)
    ) or 0
    if staff_count >= MAX_STAFF_USERS:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A maximum of {MAX_STAFF_USERS} staff users is allowed.",
        )
    salt, password_hash = hash_admin_password(payload.password)
    user = AdminUser(
        username=username,
        password_salt=salt,
        password_hash=password_hash,
        role=STAFF_ROLE,
        session_version=1,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return _serialize_staff_user(user)


@router.post("/staff-users/{user_id}/reset-password", response_model=AdminStaffUserResponse)
def admin_reset_staff_password(
    user_id: int,
    payload: AdminStaffPasswordReset,
    _owner: AdminUser = Depends(require_owner),
    db: Session = Depends(get_db),
) -> AdminStaffUserResponse:
    user = db.get(AdminUser, user_id)
    if user is None or user.role != STAFF_ROLE:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Staff user not found.")
    salt, password_hash = hash_admin_password(payload.password)
    user.password_salt = salt
    user.password_hash = password_hash
    user.session_version += 1
    db.commit()
    db.refresh(user)
    return _serialize_staff_user(user)


@router.delete("/staff-users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def admin_delete_staff_user(
    user_id: int,
    _owner: AdminUser = Depends(require_owner),
    db: Session = Depends(get_db),
) -> Response:
    user = db.get(AdminUser, user_id)
    if user is None or user.role != STAFF_ROLE:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Staff user not found.")
    db.delete(user)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/studios",
    response_model=list[AdminStudioResponse],
    dependencies=[Depends(require_admin)],
)
def admin_studios(db: Session = Depends(get_db)) -> list[AdminStudioResponse]:
    seed_studio_settings(db)
    rows = db.scalars(select(StudioSetting).order_by(StudioSetting.sort_order, StudioSetting.id))
    return [_serialize_studio(row, db) for row in rows]


@router.put(
    "/studios/{space_id}",
    response_model=AdminStudioResponse,
    dependencies=[Depends(require_owner)],
)
def admin_update_studio(
    space_id: str,
    payload: AdminStudioUpdate,
    db: Session = Depends(get_db),
) -> AdminStudioResponse:
    seed_studio_settings(db)
    studio = db.get(StudioSetting, space_id)
    if studio is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Studio space not found.")

    studio.name = payload.name.strip()
    studio.short_description = payload.short_description.strip()
    studio.brochure = payload.brochure.strip()
    studio.rules = payload.rules.strip()
    studio.hourly_rate = payload.hourly_rate
    studio.capacity = payload.capacity
    studio.dimensions = payload.dimensions.strip()
    studio.equipment_json = json.dumps(payload.equipment)
    studio.amenities_json = json.dumps(payload.amenities)
    studio.cover_image = payload.cover_image.strip()
    studio.opening_time = payload.opening_time.strftime("%H:%M")
    studio.closing_time = payload.closing_time.strftime("%H:%M")
    studio.min_duration_hours = payload.min_duration_hours
    studio.max_duration_hours = payload.max_duration_hours
    studio.is_active = payload.is_active
    db.execute(delete(StudioPurposeOption).where(StudioPurposeOption.space_id == studio.id))
    for sort_order, label in enumerate(payload.booking_purposes, start=1):
        db.add(StudioPurposeOption(space_id=studio.id, label=label, sort_order=sort_order))
    db.commit()
    db.refresh(studio)
    invalidate_public_space_cache()
    return _serialize_studio(studio, db)


def _session_user(token: str | None, db: Session) -> AdminUser | None:
    session = read_admin_session(token)
    if session is None:
        return None
    user = db.scalar(select(AdminUser).where(AdminUser.username == session.username))
    if user is None or user.session_version != session.session_version:
        return None
    return user


def _set_session_cookie(response: Response, user: AdminUser) -> None:
    response.set_cookie(
        key=SESSION_COOKIE,
        value=create_admin_session(user.username, user.session_version),
        max_age=settings.admin_session_hours * 60 * 60,
        httponly=True,
        secure=settings.admin_cookie_secure,
        samesite="strict",
        path="/",
    )


def _serialize_staff_user(user: AdminUser) -> AdminStaffUserResponse:
    return AdminStaffUserResponse(
        id=user.id,
        username=user.username,
        role=user.role,
        created_at=user.created_at.isoformat(),
    )


@router.get("/overview", response_model=AdminOverviewResponse, dependencies=[Depends(require_admin)])
def admin_overview(db: Session = Depends(get_db)) -> AdminOverviewResponse:
    today = datetime.now(ZoneInfo(settings.studio_timezone)).date().isoformat()
    confirmed = list(db.scalars(select(Booking).where(Booking.state == BookingState.CONFIRMED)))
    payment_records = {
        record.booking_id: record
        for record in db.scalars(select(PaymentRecord))
    }
    transaction_totals: dict[int, int] = {}
    refund_totals: dict[int, int] = {}
    for transaction in db.scalars(select(PaymentTransaction)):
        target = (
            transaction_totals
            if transaction.transaction_type == PaymentTransactionType.PAYMENT
            else refund_totals
        )
        target[transaction.booking_id] = target.get(transaction.booking_id, 0) + transaction.amount
    collected_value = 0
    outstanding_value = 0
    for booking in confirmed:
        record = payment_records.get(booking.id)
        amount = record.amount if record else _booking_amount(booking, db)
        payment_status = record.status if record else PaymentStatus.PENDING
        received = max(
            0,
            transaction_totals.get(booking.id, 0) - refund_totals.get(booking.id, 0),
        )
        collected_value += received
        if payment_status in {PaymentStatus.PENDING, PaymentStatus.PARTIALLY_PAID}:
            outstanding_value += max(0, amount - transaction_totals.get(booking.id, 0))
    refund_due_value = sum(
        max(
            0,
            transaction_totals.get(record.booking_id, 0)
            - refund_totals.get(record.booking_id, 0),
        )
        for record in payment_records.values()
        if record.status == PaymentStatus.REFUND_DUE
    )
    return AdminOverviewResponse(
        bookings_today=sum(booking.booking_date == today for booking in confirmed),
        upcoming_bookings=sum(bool(booking.booking_date and booking.booking_date >= today) for booking in confirmed),
        confirmed_bookings=len(confirmed),
        estimated_value=sum(_booking_amount(booking, db) for booking in confirmed),
        collected_value=collected_value,
        outstanding_value=outstanding_value,
        refund_due_value=refund_due_value,
    )


def _month_bounds(month: str | None) -> tuple[date, date, str]:
    selected_month = month or datetime.now(ZoneInfo(settings.studio_timezone)).strftime("%Y-%m")
    try:
        first_day = datetime.strptime(f"{selected_month}-01", "%Y-%m-%d").date()
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Month must use YYYY-MM format.",
        ) from error
    next_month = (
        date(first_day.year + 1, 1, 1)
        if first_day.month == 12
        else date(first_day.year, first_day.month + 1, 1)
    )
    return first_day, next_month, selected_month


def _payment_amount_maps(
    db: Session,
) -> tuple[dict[int, PaymentRecord], dict[int, int], dict[int, int]]:
    payment_records = {record.booking_id: record for record in db.scalars(select(PaymentRecord))}
    payment_totals: dict[int, int] = {}
    refund_totals: dict[int, int] = {}
    for transaction in db.scalars(select(PaymentTransaction)):
        target = (
            payment_totals
            if transaction.transaction_type == PaymentTransactionType.PAYMENT
            else refund_totals
        )
        target[transaction.booking_id] = target.get(transaction.booking_id, 0) + transaction.amount
    return payment_records, payment_totals, refund_totals


def _fund_amounts(
    bookings: list[Booking],
    payment_records: dict[int, PaymentRecord],
    payment_totals: dict[int, int],
    refund_totals: dict[int, int],
    db: Session,
) -> tuple[int, int, int]:
    estimated_amount = 0
    collected_amount = 0
    pending_amount = 0
    for booking in bookings:
        record = payment_records.get(booking.id)
        if record and record.status in {PaymentStatus.REFUND_DUE, PaymentStatus.REFUNDED, PaymentStatus.VOID}:
            continue
        amount = record.amount if record else _booking_amount(booking, db)
        received = max(
            0,
            payment_totals.get(booking.id, 0) - refund_totals.get(booking.id, 0),
        )
        estimated_amount += amount
        collected_amount += received
        if record is None or record.status in {PaymentStatus.PENDING, PaymentStatus.PARTIALLY_PAID}:
            pending_amount += max(0, amount - received)
    return estimated_amount, collected_amount, pending_amount


@router.get(
    "/overview/funds",
    response_model=AdminFundsOverviewResponse,
    dependencies=[Depends(require_admin)],
)
def admin_funds_overview(
    month: str | None = None,
    db: Session = Depends(get_db),
    year: int | None = None,
    space_id: str | None = None,
) -> AdminFundsOverviewResponse:
    if year is not None and not 2000 <= year <= 2100:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Year must be between 2000 and 2100.")
    if space_id and len(space_id) > 64:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Studio space is invalid.")
    if space_id and get_space_by_id(space_id, db, include_inactive=True) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Studio space not found.")

    statement = select(Booking).where(Booking.state == BookingState.CONFIRMED)
    if space_id:
        statement = statement.where(Booking.space_id == space_id)
    bookings = list(db.scalars(statement))

    month_first, month_next, chart_month = _month_bounds(month)
    selected_year = year or (month_first.year if month else datetime.now(ZoneInfo(settings.studio_timezone)).year)
    month_bookings = [
        booking
        for booking in bookings
        if booking.booking_date
        and month_first.isoformat() <= booking.booking_date < month_next.isoformat()
    ]
    year_prefix = f"{selected_year:04d}-"
    year_bookings = [
        booking for booking in bookings if booking.booking_date and booking.booking_date.startswith(year_prefix)
    ]
    payment_records, payment_totals, refund_totals = _payment_amount_maps(db)

    summary_amounts = _fund_amounts(bookings, payment_records, payment_totals, refund_totals, db)
    month_amounts = _fund_amounts(month_bookings, payment_records, payment_totals, refund_totals, db)
    legacy_amounts = month_amounts if month else summary_amounts
    yearly_collections = []
    for month_number in range(1, 13):
        month_prefix = f"{selected_year:04d}-{month_number:02d}-"
        month_values = _fund_amounts(
            [
                booking
                for booking in year_bookings
                if booking.booking_date and booking.booking_date.startswith(month_prefix)
            ],
            payment_records,
            payment_totals,
            refund_totals,
            db,
        )
        yearly_collections.append(
            {
                "month": month_number,
                "estimated_amount": month_values[0],
                "collected_amount": month_values[1],
                "pending_amount": month_values[2],
            }
        )

    cashflow_bookings_statement = select(Booking)
    if space_id:
        cashflow_bookings_statement = cashflow_bookings_statement.where(Booking.space_id == space_id)
    cashflow_booking_ids = {booking.id for booking in db.scalars(cashflow_bookings_statement)}
    cashflow_by_month = {
        month_number: {"received": 0, "refunded": 0}
        for month_number in range(1, 13)
    }
    if cashflow_booking_ids:
        transactions = db.scalars(
            select(PaymentTransaction).where(PaymentTransaction.booking_id.in_(cashflow_booking_ids))
        )
        for transaction in transactions:
            occurred_at = transaction.occurred_at
            if occurred_at.tzinfo is None:
                occurred_at = occurred_at.replace(tzinfo=UTC)
            local_occurred_at = occurred_at.astimezone(ZoneInfo(settings.studio_timezone))
            if local_occurred_at.year != selected_year:
                continue
            bucket = cashflow_by_month[local_occurred_at.month]
            if transaction.transaction_type == PaymentTransactionType.PAYMENT:
                bucket["received"] += transaction.amount
            else:
                bucket["refunded"] += transaction.amount
    yearly_cashflow = [
        {
            "month": month_number,
            "received_amount": cashflow_by_month[month_number]["received"],
            "refunded_amount": cashflow_by_month[month_number]["refunded"],
            "net_amount": (
                cashflow_by_month[month_number]["received"]
                - cashflow_by_month[month_number]["refunded"]
            ),
        }
        for month_number in range(1, 13)
    ]

    local_now = datetime.now(ZoneInfo(settings.studio_timezone))
    ageing_labels = {
        "upcoming": "Upcoming / not yet due",
        "overdue_1_7": "Overdue 1-7 days",
        "overdue_8_30": "Overdue 8-30 days",
        "overdue_31_plus": "Overdue 31+ days",
    }
    ageing_totals = {
        key: {"booking_count": 0, "amount": 0}
        for key in ageing_labels
    }
    outstanding_bookings = []
    for booking in bookings:
        record = payment_records.get(booking.id)
        if record and record.status not in {PaymentStatus.PENDING, PaymentStatus.PARTIALLY_PAID}:
            continue
        total_amount = record.amount if record else _booking_amount(booking, db)
        amount_paid = max(
            0,
            payment_totals.get(booking.id, 0) - refund_totals.get(booking.id, 0),
        )
        balance_due = max(0, total_amount - amount_paid)
        if not balance_due:
            continue
        booking_date = booking.booking_date or ""
        start_time = booking.start_time or "00:00"
        start_at = datetime.combine(
            date.fromisoformat(booking_date) if booking_date else date.min,
            time.fromisoformat(start_time),
            tzinfo=ZoneInfo(settings.studio_timezone),
        )
        end_at = start_at + timedelta(hours=booking.duration_hours or 0)
        if end_at >= local_now:
            ageing_bucket = "upcoming"
            days_overdue = 0
        else:
            days_overdue = max(1, (local_now.date() - end_at.date()).days)
            if days_overdue <= 7:
                ageing_bucket = "overdue_1_7"
            elif days_overdue <= 30:
                ageing_bucket = "overdue_8_30"
            else:
                ageing_bucket = "overdue_31_plus"
        ageing_totals[ageing_bucket]["booking_count"] += 1
        ageing_totals[ageing_bucket]["amount"] += balance_due
        space = get_space_by_id(booking.space_id, db, include_inactive=True)
        outstanding_bookings.append(
            {
                "id": booking.id,
                "reference": f"YNF-{booking.id:06d}",
                "customer_name": booking.customer_name or "Customer",
                "phone_number": booking.phone_number,
                "space_name": space.name if space else booking.space_id or "Studio",
                "booking_date": booking_date,
                "start_time": start_time,
                "end_time": (start_at + timedelta(hours=booking.duration_hours or 0)).strftime("%H:%M"),
                "total_amount": total_amount,
                "amount_paid": amount_paid,
                "balance_due": balance_due,
                "payment_status": (record.status if record else PaymentStatus.PENDING).value,
                "ageing_bucket": ageing_bucket,
                "days_overdue": days_overdue,
            }
        )
    outstanding_bookings.sort(key=lambda item: (item["booking_date"], item["start_time"], item["id"]))
    outstanding_ageing = [
        {
            "key": key,
            "label": label,
            "booking_count": ageing_totals[key]["booking_count"],
            "amount": ageing_totals[key]["amount"],
        }
        for key, label in ageing_labels.items()
    ]

    return AdminFundsOverviewResponse(
        month=chart_month if month else None,
        year=selected_year,
        space_id=space_id,
        estimated_amount=legacy_amounts[0],
        collected_amount=legacy_amounts[1],
        outstanding_amount=legacy_amounts[2],
        summary_estimated_amount=summary_amounts[0],
        summary_collected_amount=summary_amounts[1],
        summary_pending_amount=summary_amounts[2],
        month_estimated_amount=month_amounts[0],
        month_collected_amount=month_amounts[1],
        month_pending_amount=month_amounts[2],
        yearly_collections=yearly_collections,
        yearly_cashflow=yearly_cashflow,
        outstanding_ageing=outstanding_ageing,
        outstanding_bookings=outstanding_bookings,
    )


@router.get(
    "/overview/funds/month",
    response_model=AdminFundsMonthResponse,
    dependencies=[Depends(require_admin)],
)
def admin_funds_month(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminFundsMonthResponse:
    overview = admin_funds_overview(month=month, db=db, space_id=space_id)
    return AdminFundsMonthResponse(
        month=overview.month or _month_bounds(month)[2],
        estimated_amount=overview.month_estimated_amount,
        collected_amount=overview.month_collected_amount,
        pending_amount=overview.month_pending_amount,
    )


@router.get(
    "/overview/funds/year",
    response_model=AdminFundsYearResponse,
    dependencies=[Depends(require_admin)],
)
def admin_funds_year(
    year: int | None = None,
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminFundsYearResponse:
    overview = admin_funds_overview(db=db, year=year, space_id=space_id)
    return AdminFundsYearResponse(year=overview.year, collections=overview.yearly_collections)


@router.get(
    "/overview/funds/cashflow",
    response_model=AdminFundsCashflowResponse,
    dependencies=[Depends(require_admin)],
)
def admin_funds_cashflow(
    year: int | None = None,
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminFundsCashflowResponse:
    overview = admin_funds_overview(db=db, year=year, space_id=space_id)
    return AdminFundsCashflowResponse(year=overview.year, cashflow=overview.yearly_cashflow)


def _validate_overview_space(space_id: str | None, db: Session) -> None:
    if space_id and len(space_id) > 64:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Studio space is invalid.")
    if space_id and get_space_by_id(space_id, db, include_inactive=True) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Studio space not found.")


def _normalized_phone(value: str | None) -> str:
    if not value:
        return ""
    try:
        return normalize_booking_phone(value)
    except ValueError:
        return ""


def _same_booking_customer(first: Booking, second: Booking) -> bool:
    first_phone = _normalized_phone(first.phone_number)
    second_phone = _normalized_phone(second.phone_number)
    if first_phone and second_phone and first_phone == second_phone:
        return True
    first_email = (first.customer_email or "").strip().casefold()
    second_email = (second.customer_email or "").strip().casefold()
    return bool(first_email and second_email and first_email == second_email)


def _expiration_reminder_eligibility(
    booking: Booking,
    candidates: list[Booking],
    local_now: datetime,
) -> tuple[str, Booking | None]:
    """Classify one expired booking without using occupancy by another customer."""
    matching_rebookings = []
    hold_cutoff = datetime.now(UTC).replace(tzinfo=None) - timedelta(
        minutes=settings.razorpay_payment_hold_minutes
    )
    for candidate in candidates:
        if (
            candidate.id == booking.id
            or candidate.space_id != booking.space_id
            or candidate.booking_date != booking.booking_date
            or not _same_booking_customer(booking, candidate)
        ):
            continue
        if candidate.created_at < booking.created_at or (
            candidate.created_at == booking.created_at and candidate.id <= booking.id
        ):
            continue
        if candidate.state == BookingState.PAYMENT_PENDING and candidate.updated_at < hold_cutoff:
            continue
        if candidate.state in {BookingState.PAYMENT_PENDING, BookingState.CONFIRMED}:
            matching_rebookings.append(candidate)
    if matching_rebookings:
        return "rebooked", min(matching_rebookings, key=lambda item: (item.created_at, item.id))
    window = _booking_window(booking, ZoneInfo(settings.studio_timezone))
    if window is None or window[0] <= local_now:
        return "session_elapsed", None
    if not (booking.customer_email or "").strip():
        return "missing_email", None
    if booking.expiration_reminder_sent_at is not None:
        return "reminder_sent", None
    return "eligible", None


@router.get(
    "/overview/bookings",
    response_model=AdminBookingsOverviewResponse,
    dependencies=[Depends(require_admin)],
)
def admin_bookings_overview(
    day_offset: int = Query(default=0, ge=-1, le=1),
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminBookingsOverviewResponse:
    _validate_overview_space(space_id, db)

    summary_statement = select(Booking).where(
        Booking.booking_date.is_not(None),
        Booking.space_id.is_not(None),
    )
    if space_id:
        summary_statement = summary_statement.where(Booking.space_id == space_id)
    summary_bookings = list(db.scalars(summary_statement))

    studio_today = datetime.now(ZoneInfo(settings.studio_timezone)).date()
    selected_date = studio_today + timedelta(days=day_offset)
    day_statement = select(Booking).where(
        Booking.state == BookingState.CONFIRMED,
        Booking.booking_date == selected_date.isoformat(),
    )
    if space_id:
        day_statement = day_statement.where(Booking.space_id == space_id)
    day_bookings = list(db.scalars(day_statement.order_by(Booking.start_time, Booking.id)))
    first_day, next_month, selected_month = _month_bounds(month)
    month_statement = select(Booking).where(
        Booking.state == BookingState.CONFIRMED,
        Booking.booking_date >= first_day.isoformat(),
        Booking.booking_date < next_month.isoformat(),
    )
    if space_id:
        month_statement = month_statement.where(Booking.space_id == space_id)
    month_bookings = list(db.scalars(month_statement))
    booked_hours: dict[str, float] = {}
    for booking in month_bookings:
        if booking.space_id and booking.duration_hours:
            booked_hours[booking.space_id] = booked_hours.get(booking.space_id, 0) + booking.duration_hours

    days_in_month = (next_month - first_day).days
    utilization = []
    spaces = [
        space
        for space in list_spaces(db, include_inactive=True)
        if not space_id or space.id == space_id
    ]
    for space in spaces:
        opening = datetime.combine(first_day, time.fromisoformat(space.opening_time))
        closing = datetime.combine(first_day, time.fromisoformat(space.closing_time))
        available_hours = max(0.0, (closing - opening).total_seconds() / 3600) * days_in_month
        space_booked_hours = booked_hours.get(space.id, 0.0)
        utilization.append(
            {
                "space_id": space.id,
                "space_name": space.name,
                "booked_hours": round(space_booked_hours, 1),
                "available_hours": round(available_hours, 1),
                "utilization_percent": round(
                    (space_booked_hours / available_hours * 100) if available_hours else 0,
                    1,
                ),
            }
        )

    booking_items = []
    for booking in day_bookings:
        start = time.fromisoformat(booking.start_time or "00:00")
        start_at = datetime.combine(selected_date, start)
        end_time = (start_at + timedelta(hours=booking.duration_hours or 0)).strftime("%H:%M")
        space = get_space_by_id(booking.space_id, db, include_inactive=True)
        booking_items.append(
            {
                "id": booking.id,
                "reference": f"YNF-{booking.id:06d}",
                "space_name": space.name if space else booking.space_id or "Not selected",
                "booking_date": booking.booking_date or selected_date.isoformat(),
                "start_time": booking.start_time or "00:00",
                "end_time": end_time,
                "customer_name": booking.customer_name or "Incomplete booking",
                "phone_number": booking.phone_number,
                "purpose": booking.purpose,
            }
        )

    local_now = datetime.now(ZoneInfo(settings.studio_timezone))
    payment_records, payment_totals, refund_totals = _payment_amount_maps(db)
    expired_statement = select(Booking).where(Booking.state == BookingState.EXPIRED)
    if space_id:
        expired_statement = expired_statement.where(Booking.space_id == space_id)
    expired_bookings = list(
        db.scalars(
            expired_statement.order_by(Booking.updated_at.desc(), Booking.id.desc()).limit(100)
        )
    )
    candidate_dates = {booking.booking_date for booking in expired_bookings if booking.booking_date}
    candidate_spaces = {booking.space_id for booking in expired_bookings if booking.space_id}
    reminder_candidates = (
        list(
            db.scalars(
                select(Booking).where(
                    Booking.state.in_([BookingState.PAYMENT_PENDING, BookingState.CONFIRMED]),
                    Booking.booking_date.in_(candidate_dates),
                    Booking.space_id.in_(candidate_spaces),
                )
            )
        )
        if candidate_dates and candidate_spaces
        else []
    )
    reminder_states = {
        booking.id: _expiration_reminder_eligibility(
            booking,
            reminder_candidates,
            local_now,
        )
        for booking in expired_bookings
    }
    expired_items = [
        {
            **_overview_booking_item(booking, db),
            "payment_status": (
                payment_records[booking.id].status.value
                if booking.id in payment_records
                else PaymentStatus.VOID.value
            ),
            "reminder_eligible": reminder_states[booking.id][0] == "eligible",
            "reminder_status": reminder_states[booking.id][0],
            "rebooked_reference": (
                f"YNF-{reminder_states[booking.id][1].id:06d}"
                if reminder_states[booking.id][1] is not None
                else None
            ),
            "expiration_reminder_sent_at": (
                booking.expiration_reminder_sent_at.isoformat()
                if booking.expiration_reminder_sent_at
                else None
            ),
        }
        for booking in expired_bookings
    ]
    active_statement = select(Booking).where(
        Booking.state.in_([BookingState.CONFIRMED, BookingState.PAYMENT_PENDING])
    )
    if space_id:
        active_statement = active_statement.where(Booking.space_id == space_id)
    active_bookings = list(db.scalars(active_statement))
    action_items = []
    for booking in active_bookings:
        window = _booking_window(booking, ZoneInfo(settings.studio_timezone))
        if window is None:
            continue
        _, end_at = window
        space = get_space_by_id(booking.space_id, db, include_inactive=True)
        space_name = space.name if space else booking.space_id or "Studio"
        record = payment_records.get(booking.id)
        total_amount = record.amount if record else _booking_amount(booking, db)
        amount_paid = max(0, payment_totals.get(booking.id, 0) - refund_totals.get(booking.id, 0))
        balance_due = max(0, total_amount - amount_paid)
        common = {
            "booking_id": booking.id,
            "reference": f"YNF-{booking.id:06d}",
            "customer_name": booking.customer_name or "Customer",
            "phone_number": booking.phone_number,
            "space_id": booking.space_id or "",
            "space_name": space_name,
            "booking_date": booking.booking_date or "",
            "start_time": booking.start_time or "",
            "end_time": end_at.strftime("%H:%M"),
            "balance_due": balance_due,
        }

        if end_at >= local_now and not booking.calendar_event_id:
            action_items.append(
                {
                    **common,
                    "id": f"calendar-missing-{booking.id}",
                    "kind": "calendar_missing",
                    "priority": "urgent",
                    "title": "Calendar event missing",
                    "message": "This active booking has no linked Google Calendar event.",
                }
            )

        if booking.state == BookingState.PAYMENT_PENDING:
            created_at = booking.created_at.replace(tzinfo=UTC) if booking.created_at.tzinfo is None else booking.created_at
            hold_expires_at = created_at.astimezone(ZoneInfo(settings.studio_timezone)) + timedelta(
                minutes=settings.razorpay_payment_hold_minutes
            )
            expired = hold_expires_at <= local_now
            action_items.append(
                {
                    **common,
                    "id": f"awaiting-confirmation-{booking.id}",
                    "kind": "awaiting_confirmation",
                    "priority": "urgent" if expired else "warning",
                    "title": "Expired hold needs review" if expired else "Awaiting payment confirmation",
                    "message": (
                        "The payment hold has passed its expiry time."
                        if expired
                        else f"Payment hold expires at {hold_expires_at:%d %b %Y, %I:%M %p}."
                    ),
                }
            )
            continue

        payment_status = record.status if record else PaymentStatus.PENDING
        if balance_due and payment_status in {PaymentStatus.PENDING, PaymentStatus.PARTIALLY_PAID}:
            overdue = end_at < local_now
            action_items.append(
                {
                    **common,
                    "id": f"payment-{booking.id}",
                    "kind": "overdue_payment" if overdue else "upcoming_payment",
                    "priority": "urgent" if overdue else "warning",
                    "title": (
                        "Payment overdue"
                        if overdue
                        else "Partially paid booking" if payment_status == PaymentStatus.PARTIALLY_PAID
                        else "Upcoming payment pending"
                    ),
                    "message": f"{space_name} has a balance of ₹{balance_due:,}.",
                }
            )
    action_items.sort(
        key=lambda item: (
            0 if item["priority"] == "urgent" else 1,
            item["booking_date"],
            item["start_time"],
            item["id"],
        )
    )
    return AdminBookingsOverviewResponse(
        space_id=space_id,
        summary_total_bookings=len(summary_bookings),
        summary_confirmed_bookings=sum(
            booking.state == BookingState.CONFIRMED for booking in summary_bookings
        ),
        summary_cancelled_bookings=sum(
            booking.state == BookingState.CANCELLED for booking in summary_bookings
        ),
        summary_expired_bookings=sum(
            booking.state == BookingState.EXPIRED for booking in summary_bookings
        ),
        expired_bookings=expired_items,
        selected_date=selected_date.isoformat(),
        total_bookings=len(booking_items),
        bookings=booking_items,
        utilization_month=selected_month,
        studio_utilization=utilization,
        action_items=action_items,
    )


@router.post(
    "/bookings/{booking_id}/expiration-reminder",
    response_model=AdminExpirationReminderResponse,
    dependencies=[Depends(require_owner)],
)
def admin_send_expiration_reminder(
    booking_id: int,
    db: Session = Depends(get_db),
) -> AdminExpirationReminderResponse:
    booking = db.get(Booking, booking_id)
    if booking is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")
    if booking.state != BookingState.EXPIRED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only an expired booking can receive this reminder.",
        )

    service = BookingApplicationService(db)
    with service.booking_creation_guard(booking.space_id or "", booking.booking_date or ""):
        db.refresh(booking)
        candidates = list(
            db.scalars(
                select(Booking).where(
                    Booking.id != booking.id,
                    Booking.state.in_([BookingState.PAYMENT_PENDING, BookingState.CONFIRMED]),
                    Booking.space_id == booking.space_id,
                    Booking.booking_date == booking.booking_date,
                )
            )
        )
        reminder_status, rebooked = _expiration_reminder_eligibility(
            booking,
            candidates,
            datetime.now(ZoneInfo(settings.studio_timezone)),
        )
        if reminder_status == "rebooked":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"The customer has already re-booked as YNF-{rebooked.id:06d}.",
            )
        if reminder_status == "session_elapsed":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="The original session date and time have already elapsed.",
            )
        if reminder_status == "missing_email":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This booking does not have a customer email address.",
            )
        if reminder_status == "reminder_sent":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An expiration reminder has already been sent for this booking.",
            )
        if not service.email.send_booking_expired(booking):
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="The reminder email could not be delivered. Please try again.",
            )
        booking.expiration_reminder_sent_at = utc_now()
        db.commit()
        sent_at = booking.expiration_reminder_sent_at

    return AdminExpirationReminderResponse(
        reference=f"YNF-{booking.id:06d}",
        sent_at=f"{sent_at.isoformat()}Z",
    )


@router.get(
    "/overview/bookings/day",
    response_model=AdminBookingsDayResponse,
    dependencies=[Depends(require_admin)],
)
def admin_bookings_day(
    day_offset: int = Query(default=0, ge=-1, le=1),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminBookingsDayResponse:
    _validate_overview_space(space_id, db)
    selected_date = datetime.now(ZoneInfo(settings.studio_timezone)).date() + timedelta(days=day_offset)
    statement = select(Booking).where(
        Booking.state == BookingState.CONFIRMED,
        Booking.booking_date == selected_date.isoformat(),
    )
    if space_id:
        statement = statement.where(Booking.space_id == space_id)
    bookings = list(db.scalars(statement.order_by(Booking.start_time, Booking.id)))
    return AdminBookingsDayResponse(
        selected_date=selected_date.isoformat(),
        total_bookings=len(bookings),
        bookings=[_overview_booking_item(booking, db) for booking in bookings],
    )


@router.get(
    "/overview/bookings/utilization",
    response_model=AdminBookingsUtilizationResponse,
    dependencies=[Depends(require_admin)],
)
def admin_bookings_utilization(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminBookingsUtilizationResponse:
    _validate_overview_space(space_id, db)
    first_day, next_month, selected_month = _month_bounds(month)
    return AdminBookingsUtilizationResponse(
        month=selected_month,
        studios=_studio_utilization_between(first_day, next_month, db, space_id),
    )


@router.get(
    "/overview/bookings/demand",
    response_model=AdminBookingsDemandResponse,
    dependencies=[Depends(require_admin)],
)
def admin_bookings_demand(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminBookingsDemandResponse:
    _validate_overview_space(space_id, db)
    first_day, next_month, selected_month = _month_bounds(month)
    demand = _booking_demand_between(first_day, next_month, db, space_id)
    return AdminBookingsDemandResponse(
        month=selected_month,
        weekdays=demand["weekdays"],
        time_bands=demand["time_bands"],
        popular_slots=demand["popular_slots"],
    )


def _overview_booking_item(booking: Booking, db: Session) -> dict[str, object]:
    booking_day = date.fromisoformat(booking.booking_date or date.today().isoformat())
    start = time.fromisoformat(booking.start_time or "00:00")
    end_time = (
        datetime.combine(booking_day, start) + timedelta(hours=booking.duration_hours or 0)
    ).strftime("%H:%M")
    space = get_space_by_id(booking.space_id, db, include_inactive=True)
    return {
        "id": booking.id,
        "reference": f"YNF-{booking.id:06d}",
        "space_name": space.name if space else booking.space_id or "Not selected",
        "booking_date": booking.booking_date or booking_day.isoformat(),
        "start_time": booking.start_time or "00:00",
        "end_time": end_time,
        "customer_name": booking.customer_name or "Incomplete booking",
        "phone_number": booking.phone_number,
        "purpose": booking.purpose,
    }


def _studio_utilization_between(
    date_from: date,
    date_to_exclusive: date,
    db: Session,
    space_id: str | None,
) -> list[dict[str, object]]:
    statement = select(Booking).where(
        Booking.state == BookingState.CONFIRMED,
        Booking.booking_date >= date_from.isoformat(),
        Booking.booking_date < date_to_exclusive.isoformat(),
    )
    if space_id:
        statement = statement.where(Booking.space_id == space_id)
    booked_hours: dict[str, float] = {}
    for booking in db.scalars(statement):
        if booking.space_id and booking.duration_hours:
            booked_hours[booking.space_id] = booked_hours.get(booking.space_id, 0) + booking.duration_hours

    day_count = (date_to_exclusive - date_from).days
    results = []
    for space in list_spaces(db, include_inactive=True):
        if space_id and space.id != space_id:
            continue
        opening = datetime.combine(date_from, time.fromisoformat(space.opening_time))
        closing = datetime.combine(date_from, time.fromisoformat(space.closing_time))
        available_hours = max(0.0, (closing - opening).total_seconds() / 3600) * day_count
        space_booked_hours = booked_hours.get(space.id, 0.0)
        results.append(
            {
                "space_id": space.id,
                "space_name": space.name,
                "booked_hours": round(space_booked_hours, 1),
                "available_hours": round(available_hours, 1),
                "utilization_percent": round(
                    space_booked_hours / available_hours * 100 if available_hours else 0,
                    1,
                ),
            }
        )
    return results


def _booking_demand_between(
    date_from: date,
    date_to_exclusive: date,
    db: Session,
    space_id: str | None,
) -> dict[str, list[dict[str, object]]]:
    statement = select(Booking).where(
        Booking.state == BookingState.CONFIRMED,
        Booking.booking_date >= date_from.isoformat(),
        Booking.booking_date < date_to_exclusive.isoformat(),
    )
    if space_id:
        statement = statement.where(Booking.space_id == space_id)
    bookings = list(db.scalars(statement))

    weekday_names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    weekday_values = {
        weekday: {"booking_count": 0, "booked_hours": 0.0}
        for weekday in range(7)
    }
    band_definitions = [
        ("morning", "Morning", "9 AM to 12 PM", 9 * 60, 12 * 60),
        ("afternoon", "Afternoon", "12 PM to 5 PM", 12 * 60, 17 * 60),
        ("evening", "Evening", "5 PM to closing", 17 * 60, 24 * 60),
    ]
    band_values = {
        key: {"booking_count": 0, "booked_hours": 0.0}
        for key, _, _, _, _ in band_definitions
    }
    popular_values: dict[tuple[int, str], dict[str, float | int]] = {}

    for booking in bookings:
        if not booking.booking_date or not booking.start_time:
            continue
        booking_day = date.fromisoformat(booking.booking_date)
        start = time.fromisoformat(booking.start_time)
        start_minutes = start.hour * 60 + start.minute
        duration_minutes = max(0, round(float(booking.duration_hours or 0) * 60))
        end_minutes = min(24 * 60, start_minutes + duration_minutes)
        if end_minutes <= start_minutes:
            continue

        weekday = booking_day.weekday()
        weekday_values[weekday]["booking_count"] += 1
        weekday_values[weekday]["booked_hours"] += duration_minutes / 60

        for key, _, _, band_start, band_end in band_definitions:
            overlap_minutes = max(0, min(end_minutes, band_end) - max(start_minutes, band_start))
            if overlap_minutes:
                band_values[key]["booking_count"] += 1
                band_values[key]["booked_hours"] += overlap_minutes / 60

        slot_key = (weekday, booking.start_time)
        slot = popular_values.setdefault(slot_key, {"booking_count": 0, "booked_hours": 0.0})
        slot["booking_count"] += 1
        slot["booked_hours"] += duration_minutes / 60

    total_weekday_hours = sum(float(item["booked_hours"]) for item in weekday_values.values())
    weekdays = [
        {
            "weekday": weekday,
            "weekday_name": weekday_names[weekday],
            "booking_count": int(values["booking_count"]),
            "booked_hours": round(float(values["booked_hours"]), 1),
            "share_percent": round(
                float(values["booked_hours"]) / total_weekday_hours * 100
                if total_weekday_hours
                else 0,
                1,
            ),
        }
        for weekday, values in sorted(
            weekday_values.items(),
            key=lambda item: (-float(item[1]["booked_hours"]), item[0]),
        )
    ]

    total_band_hours = sum(float(item["booked_hours"]) for item in band_values.values())
    time_bands = [
        {
            "key": key,
            "label": label,
            "time_range": time_range,
            "booking_count": int(band_values[key]["booking_count"]),
            "booked_hours": round(float(band_values[key]["booked_hours"]), 1),
            "share_percent": round(
                float(band_values[key]["booked_hours"]) / total_band_hours * 100
                if total_band_hours
                else 0,
                1,
            ),
        }
        for key, label, time_range, _, _ in band_definitions
    ]

    popular_slots = [
        {
            "weekday": weekday,
            "weekday_name": weekday_names[weekday],
            "start_time": start_time,
            "booking_count": int(values["booking_count"]),
            "booked_hours": round(float(values["booked_hours"]), 1),
        }
        for (weekday, start_time), values in sorted(
            popular_values.items(),
            key=lambda item: (
                -int(item[1]["booking_count"]),
                -float(item[1]["booked_hours"]),
                item[0][0],
                item[0][1],
            ),
        )[:5]
    ]
    return {
        "weekdays": weekdays,
        "time_bands": time_bands,
        "popular_slots": popular_slots,
    }


def _purpose_utilization_between(
    date_from: date,
    date_to_exclusive: date,
    db: Session,
    space_id: str | None,
) -> list[dict[str, object]]:
    statement = select(Booking).where(
        Booking.state == BookingState.CONFIRMED,
        Booking.booking_date >= date_from.isoformat(),
        Booking.booking_date < date_to_exclusive.isoformat(),
    )
    if space_id:
        statement = statement.where(Booking.space_id == space_id)
    grouped: dict[str, dict[str, float | int]] = {}
    total_hours = 0.0
    for booking in db.scalars(statement):
        purpose = (booking.purpose or "Not specified").strip() or "Not specified"
        item = grouped.setdefault(purpose, {"booking_count": 0, "booked_hours": 0.0})
        item["booking_count"] = int(item["booking_count"]) + 1
        item["booked_hours"] = float(item["booked_hours"]) + float(booking.duration_hours or 0)
        total_hours += float(booking.duration_hours or 0)
    return [
        {
            "purpose": purpose,
            "booking_count": int(values["booking_count"]),
            "booked_hours": round(float(values["booked_hours"]), 1),
            "utilization_percent": round(
                float(values["booked_hours"]) / total_hours * 100 if total_hours else 0,
                1,
            ),
        }
        for purpose, values in sorted(
            grouped.items(),
            key=lambda item: (-float(item[1]["booked_hours"]), item[0].casefold()),
        )
    ]


@router.get(
    "/overview/bookings/upcoming",
    response_model=AdminBookingsUpcomingResponse,
    dependencies=[Depends(require_admin)],
)
def admin_bookings_upcoming(
    date_from: date,
    date_to: date,
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminBookingsUpcomingResponse:
    _validate_overview_space(space_id, db)
    if date_from > date_to:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="From date cannot be after To date.")
    local_now = datetime.now(ZoneInfo(settings.studio_timezone))
    statement = select(Booking).where(
        Booking.state == BookingState.CONFIRMED,
        Booking.booking_date >= date_from.isoformat(),
        Booking.booking_date <= date_to.isoformat(),
    )
    if space_id:
        statement = statement.where(Booking.space_id == space_id)
    bookings = [
        booking
        for booking in db.scalars(statement.order_by(Booking.booking_date, Booking.start_time, Booking.id))
        if (window := _booking_window(booking, ZoneInfo(settings.studio_timezone))) is not None
        and window[0] >= local_now
    ]
    return AdminBookingsUpcomingResponse(
        date_from=date_from.isoformat(),
        date_to=date_to.isoformat(),
        bookings=[_overview_booking_item(booking, db) for booking in bookings],
    )


@router.get(
    "/overview/bookings/utilization/year",
    response_model=AdminBookingsYearUtilizationResponse,
    dependencies=[Depends(require_admin)],
)
def admin_bookings_year_utilization(
    year: int | None = None,
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminBookingsYearUtilizationResponse:
    _validate_overview_space(space_id, db)
    selected_year = year or datetime.now(ZoneInfo(settings.studio_timezone)).year
    if not 2000 <= selected_year <= 2100:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Year must be between 2000 and 2100.")
    return AdminBookingsYearUtilizationResponse(
        year=selected_year,
        studios=_studio_utilization_between(
            date(selected_year, 1, 1), date(selected_year + 1, 1, 1), db, space_id
        ),
    )


@router.get(
    "/overview/bookings/purposes/month",
    response_model=AdminBookingsPurposeMonthResponse,
    dependencies=[Depends(require_admin)],
)
def admin_bookings_purpose_month(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminBookingsPurposeMonthResponse:
    _validate_overview_space(space_id, db)
    first_day, next_month, selected_month = _month_bounds(month)
    return AdminBookingsPurposeMonthResponse(
        month=selected_month,
        purposes=_purpose_utilization_between(first_day, next_month, db, space_id),
    )


@router.get(
    "/overview/bookings/purposes/year",
    response_model=AdminBookingsPurposeYearResponse,
    dependencies=[Depends(require_admin)],
)
def admin_bookings_purpose_year(
    year: int | None = None,
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminBookingsPurposeYearResponse:
    _validate_overview_space(space_id, db)
    selected_year = year or datetime.now(ZoneInfo(settings.studio_timezone)).year
    if not 2000 <= selected_year <= 2100:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Year must be between 2000 and 2100.")
    return AdminBookingsPurposeYearResponse(
        year=selected_year,
        purposes=_purpose_utilization_between(
            date(selected_year, 1, 1), date(selected_year + 1, 1, 1), db, space_id
        ),
    )


@router.get(
    "/overview/bookings/conversion",
    response_model=AdminBookingConversionResponse,
    dependencies=[Depends(require_admin)],
)
def admin_bookings_conversion(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminBookingConversionResponse:
    _validate_overview_space(space_id, db)
    first_day, next_month, selected_month = _month_bounds(month)
    statement = select(Booking).where(
        Booking.booking_date.is_not(None),
        Booking.space_id.is_not(None),
    )
    if space_id:
        statement = statement.where(Booking.space_id == space_id)
    timezone = ZoneInfo(settings.studio_timezone)
    bookings = []
    for booking in db.scalars(statement):
        created_at = booking.created_at
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=UTC)
        created_date = created_at.astimezone(timezone).date()
        if first_day <= created_date < next_month:
            bookings.append(booking)
    total_requests = len(bookings)
    confirmed = sum(booking.state == BookingState.CONFIRMED for booking in bookings)
    return AdminBookingConversionResponse(
        month=selected_month,
        total_requests=total_requests,
        confirmed=confirmed,
        payment_pending=sum(booking.state == BookingState.PAYMENT_PENDING for booking in bookings),
        expired=sum(booking.state == BookingState.EXPIRED for booking in bookings),
        cancelled=sum(booking.state == BookingState.CANCELLED for booking in bookings),
        conversion_percent=round(confirmed / total_requests * 100 if total_requests else 0, 1),
    )


@router.get(
    "/overview/bookings/capacity",
    response_model=AdminBookingsCapacityResponse,
    dependencies=[Depends(require_admin)],
)
def admin_bookings_capacity(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminBookingsCapacityResponse:
    _validate_overview_space(space_id, db)
    first_day, next_month, selected_month = _month_bounds(month)
    booking_statement = select(Booking).where(
        Booking.state == BookingState.CONFIRMED,
        Booking.booking_date >= first_day.isoformat(),
        Booking.booking_date < next_month.isoformat(),
    )
    block_statement = select(AvailabilityBlock).where(
        AvailabilityBlock.booking_date >= first_day.isoformat(),
        AvailabilityBlock.booking_date < next_month.isoformat(),
    )
    if space_id:
        booking_statement = booking_statement.where(Booking.space_id == space_id)
        block_statement = block_statement.where(AvailabilityBlock.space_id == space_id)
    booked_hours: dict[str, float] = {}
    for booking in db.scalars(booking_statement):
        if booking.space_id:
            booked_hours[booking.space_id] = booked_hours.get(booking.space_id, 0) + float(
                booking.duration_hours or 0
            )
    blocked_hours: dict[str, float] = {}
    for block in db.scalars(block_statement):
        blocked_hours[block.space_id] = blocked_hours.get(block.space_id, 0) + float(
            block.duration_hours or 0
        )
    day_count = (next_month - first_day).days
    studios = []
    for space in list_spaces(db, include_inactive=True):
        if space_id and space.id != space_id:
            continue
        opening = datetime.combine(first_day, time.fromisoformat(space.opening_time))
        closing = datetime.combine(first_day, time.fromisoformat(space.closing_time))
        operating = max(0.0, (closing - opening).total_seconds() / 3600) * day_count
        booked = booked_hours.get(space.id, 0.0)
        blocked = blocked_hours.get(space.id, 0.0)
        idle = max(0.0, operating - booked - blocked)
        studios.append(
            {
                "space_id": space.id,
                "space_name": space.name,
                "operating_hours": round(operating, 1),
                "booked_hours": round(booked, 1),
                "blocked_hours": round(blocked, 1),
                "idle_hours": round(idle, 1),
                "booked_percent": round(booked / operating * 100 if operating else 0, 1),
                "blocked_percent": round(blocked / operating * 100 if operating else 0, 1),
                "idle_percent": round(idle / operating * 100 if operating else 0, 1),
            }
        )
    return AdminBookingsCapacityResponse(month=selected_month, studios=studios)


def _customer_identity(booking: Booking) -> str:
    phone = _normalized_phone(booking.phone_number)
    if phone:
        return f"phone:{phone}"
    email = (booking.customer_email or "").strip().casefold()
    return f"email:{email}" if email else f"booking:{booking.id}"


def _confirmed_customer_groups(
    db: Session,
    space_id: str | None,
) -> tuple[list[Booking], dict[str, list[Booking]]]:
    statement = select(Booking).where(
        Booking.state == BookingState.CONFIRMED,
        Booking.booking_date.is_not(None),
        Booking.space_id.is_not(None),
    )
    if space_id:
        statement = statement.where(Booking.space_id == space_id)
    bookings = list(db.scalars(statement))
    grouped: dict[str, list[Booking]] = {}
    for booking in bookings:
        grouped.setdefault(_customer_identity(booking), []).append(booking)
    return bookings, grouped


def _customer_insight_items(
    groups: dict[str, list[Booking]],
    db: Session,
) -> list[dict[str, object]]:
    payment_amounts = {
        record.booking_id: record.amount for record in db.scalars(select(PaymentRecord))
    }
    items = []
    for bookings in groups.values():
        latest = max(
            bookings,
            key=lambda booking: (
                booking.booking_date or "",
                booking.start_time or "",
                booking.id,
            ),
        )
        space = get_space_by_id(latest.space_id, db, include_inactive=True)
        items.append(
            {
                "customer_name": latest.customer_name or "Customer",
                "phone_number": latest.phone_number,
                "customer_email": latest.customer_email,
                "booking_count": len(bookings),
                "booked_hours": round(sum(float(item.duration_hours or 0) for item in bookings), 1),
                "booking_amount": sum(
                    payment_amounts[item.id]
                    if item.id in payment_amounts
                    else _booking_amount(item, db)
                    for item in bookings
                ),
                "last_booking_date": latest.booking_date or "",
                "last_booking_start_time": latest.start_time or "00:00",
                "last_space_name": space.name if space else latest.space_id or "Not selected",
            }
        )
    return items


@router.get(
    "/overview/customers",
    response_model=AdminCustomersOverviewResponse,
    dependencies=[Depends(require_admin)],
)
def admin_customers_overview(
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminCustomersOverviewResponse:
    _validate_overview_space(space_id, db)
    bookings, groups = _confirmed_customer_groups(db, space_id)
    items = _customer_insight_items(groups, db)
    repeat_customers = sum(item["booking_count"] >= 2 for item in items)
    total_customers = len(items)
    return AdminCustomersOverviewResponse(
        space_id=space_id,
        total_customers=total_customers,
        repeat_customers=repeat_customers,
        repeat_rate=round(repeat_customers / total_customers * 100 if total_customers else 0, 1),
        confirmed_bookings=len(bookings),
        top_by_hours=sorted(
            items,
            key=lambda item: (-float(item["booked_hours"]), -int(item["booking_count"]), str(item["customer_name"]).casefold()),
        )[:10],
        top_by_amount=sorted(
            items,
            key=lambda item: (-int(item["booking_amount"]), -int(item["booking_count"]), str(item["customer_name"]).casefold()),
        )[:10],
        recent_customers=sorted(
            items,
            key=lambda item: (str(item["last_booking_date"]), str(item["last_booking_start_time"])),
            reverse=True,
        )[:10],
    )


@router.get(
    "/overview/customers/month",
    response_model=AdminCustomersMonthResponse,
    dependencies=[Depends(require_admin)],
)
def admin_customers_month(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminCustomersMonthResponse:
    _validate_overview_space(space_id, db)
    first_day, next_month, selected_month = _month_bounds(month)
    _, groups = _confirmed_customer_groups(db, space_id)
    active_customers = 0
    new_customers = 0
    returning_customers = 0
    for bookings in groups.values():
        booking_dates = [
            date.fromisoformat(booking.booking_date)
            for booking in bookings
            if booking.booking_date
        ]
        if not any(first_day <= booking_date < next_month for booking_date in booking_dates):
            continue
        active_customers += 1
        if min(booking_dates) >= first_day:
            new_customers += 1
        else:
            returning_customers += 1
    return AdminCustomersMonthResponse(
        month=selected_month,
        active_customers=active_customers,
        new_customers=new_customers,
        returning_customers=returning_customers,
        returning_rate=round(
            returning_customers / active_customers * 100 if active_customers else 0,
            1,
        ),
    )


@router.get(
    "/overview/unavailability",
    response_model=AdminUnavailabilityOverviewResponse,
    dependencies=[Depends(require_admin)],
)
def admin_unavailability_overview(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    year: int | None = None,
    space_id: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
) -> AdminUnavailabilityOverviewResponse:
    if year is not None and not 2000 <= year <= 2100:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Year must be between 2000 and 2100.")
    if space_id and len(space_id) > 64:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Studio space is invalid.")
    if space_id and get_space_by_id(space_id, db, include_inactive=True) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Studio space not found.")

    studio_now = datetime.now(ZoneInfo(settings.studio_timezone))
    week_start = studio_now.date() - timedelta(days=studio_now.weekday())
    blocked_from = date_from or week_start
    blocked_to = date_to or (week_start + timedelta(days=6))
    if blocked_from > blocked_to:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The blocked-time start date must be on or before the end date.",
        )

    first_day, next_month, selected_month = _month_bounds(month)
    selected_year = year or (first_day.year if month else studio_now.year)
    statement = select(AvailabilityBlock)
    if space_id:
        statement = statement.where(AvailabilityBlock.space_id == space_id)
    blocks = list(db.scalars(statement))
    month_blocks = [
        block
        for block in blocks
        if first_day.isoformat() <= block.booking_date < next_month.isoformat()
    ]
    year_prefix = f"{selected_year:04d}-"
    year_blocks = [block for block in blocks if block.booking_date.startswith(year_prefix)]
    upcoming_blocks = []
    for block in blocks:
        block_date = date.fromisoformat(block.booking_date)
        block_start = datetime.combine(
            block_date,
            time.fromisoformat(block.start_time),
            tzinfo=ZoneInfo(settings.studio_timezone),
        )
        if not blocked_from <= block_date <= blocked_to or block_start < studio_now:
            continue
        block_end = block_start + timedelta(hours=block.duration_hours)
        space = get_space_by_id(block.space_id, db, include_inactive=True)
        upcoming_blocks.append(
            {
                "id": block.id,
                "space_id": block.space_id,
                "space_name": space.name if space else block.space_id,
                "booking_date": block.booking_date,
                "start_time": block.start_time,
                "end_time": block_end.strftime("%H:%M"),
                "duration_hours": block.duration_hours,
                "reason": block.reason or "Other",
                "collaboration_name": block.collaboration_name,
                "details": block.details or block.collaboration_details,
            }
        )
    upcoming_blocks.sort(key=lambda item: (item["booking_date"], item["start_time"], item["id"]))

    def reason_breakdown(items: list[AvailabilityBlock]) -> list[dict[str, str | float]]:
        reason_hours: dict[str, float] = {}
        for block in items:
            reason = block.reason or "Other"
            reason_hours[reason] = reason_hours.get(reason, 0) + block.duration_hours
        return [
            {"reason": reason, "blocked_hours": round(hours, 1)}
            for reason, hours in sorted(reason_hours.items(), key=lambda item: (-item[1], item[0]))
        ]

    summary_reasons = reason_breakdown(blocks)
    month_reasons = reason_breakdown(month_blocks)
    year_reasons = reason_breakdown(year_blocks)
    yearly_blocked_hours = []
    for month_number in range(1, 13):
        month_prefix = f"{selected_year:04d}-{month_number:02d}-"
        yearly_blocked_hours.append(
            {
                "month": month_number,
                "blocked_hours": round(
                    sum(
                        block.duration_hours
                        for block in year_blocks
                        if block.booking_date.startswith(month_prefix)
                    ),
                    1,
                ),
            }
        )
    month_hours_by_space: dict[str, float] = {}
    for block in month_blocks:
        month_hours_by_space[block.space_id] = (
            month_hours_by_space.get(block.space_id, 0) + block.duration_hours
        )
    month_studio_hours = [
        {
            "space_id": space.id,
            "space_name": space.name,
            "blocked_hours": round(month_hours_by_space.get(space.id, 0), 1),
        }
        for space in list_spaces(db, include_inactive=True)
        if not space_id or space.id == space_id
    ]
    summary_total = round(sum(item["blocked_hours"] for item in summary_reasons), 1)
    month_total = round(sum(item["blocked_hours"] for item in month_reasons), 1)
    year_total = round(sum(item["blocked_hours"] for item in year_reasons), 1)
    return AdminUnavailabilityOverviewResponse(
        month=selected_month,
        year=selected_year,
        space_id=space_id,
        blocked_date_from=blocked_from.isoformat(),
        blocked_date_to=blocked_to.isoformat(),
        upcoming_blocks=upcoming_blocks,
        total_blocked_hours=month_total,
        reasons=month_reasons,
        summary_total_blocked_hours=summary_total,
        month_total_blocked_hours=month_total,
        year_total_blocked_hours=year_total,
        month_reasons=month_reasons,
        year_reasons=year_reasons,
        yearly_blocked_hours=yearly_blocked_hours,
        month_studio_hours=month_studio_hours,
    )


@router.get(
    "/overview/unavailability/upcoming",
    response_model=AdminUpcomingBlocksResponse,
    dependencies=[Depends(require_admin)],
)
def admin_unavailability_upcoming(
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminUpcomingBlocksResponse:
    overview = admin_unavailability_overview(
        month=None,
        db=db,
        year=None,
        space_id=space_id,
        date_from=date_from,
        date_to=date_to,
    )
    return AdminUpcomingBlocksResponse(
        date_from=overview.blocked_date_from,
        date_to=overview.blocked_date_to,
        blocks=overview.upcoming_blocks,
    )


@router.get(
    "/overview/unavailability/month",
    response_model=AdminUnavailabilityMonthResponse,
    dependencies=[Depends(require_admin)],
)
def admin_unavailability_month(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminUnavailabilityMonthResponse:
    overview = admin_unavailability_overview(
        month=month,
        db=db,
        year=None,
        space_id=space_id,
        date_from=None,
        date_to=None,
    )
    return AdminUnavailabilityMonthResponse(
        month=overview.month,
        total_blocked_hours=overview.month_total_blocked_hours,
        reasons=overview.month_reasons,
    )


@router.get(
    "/overview/unavailability/year",
    response_model=AdminUnavailabilityYearResponse,
    dependencies=[Depends(require_admin)],
)
def admin_unavailability_year(
    year: int | None = None,
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminUnavailabilityYearResponse:
    overview = admin_unavailability_overview(
        month=None,
        db=db,
        year=year,
        space_id=space_id,
        date_from=None,
        date_to=None,
    )
    return AdminUnavailabilityYearResponse(
        year=overview.year,
        total_blocked_hours=overview.year_total_blocked_hours,
        reasons=overview.year_reasons,
    )


@router.get(
    "/overview/unavailability/trend",
    response_model=AdminUnavailabilityTrendResponse,
    dependencies=[Depends(require_admin)],
)
def admin_unavailability_trend(
    year: int | None = None,
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminUnavailabilityTrendResponse:
    overview = admin_unavailability_overview(
        month=None,
        db=db,
        year=year,
        space_id=space_id,
        date_from=None,
        date_to=None,
    )
    return AdminUnavailabilityTrendResponse(
        year=overview.year,
        months=overview.yearly_blocked_hours,
    )


@router.get(
    "/overview/unavailability/studios",
    response_model=AdminUnavailabilityStudioResponse,
    dependencies=[Depends(require_admin)],
)
def admin_unavailability_studios(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminUnavailabilityStudioResponse:
    overview = admin_unavailability_overview(
        month=month,
        db=db,
        year=None,
        space_id=space_id,
        date_from=None,
        date_to=None,
    )
    return AdminUnavailabilityStudioResponse(
        month=overview.month,
        studios=overview.month_studio_hours,
    )


@router.get(
    "/overview/unavailability/collaborations",
    response_model=AdminCollaborationUsageResponse,
    dependencies=[Depends(require_admin)],
)
def admin_unavailability_collaborations(
    period: str = Query(default="month", pattern=r"^(month|year)$"),
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    year: int | None = None,
    db: Session = Depends(get_db),
    space_id: str | None = None,
) -> AdminCollaborationUsageResponse:
    _validate_overview_space(space_id, db)
    first_day, next_month, selected_month = _month_bounds(month)
    selected_year = first_day.year if period == "month" else (year or first_day.year)
    if not 2000 <= selected_year <= 2100:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Year must be between 2000 and 2100.")
    range_start = first_day if period == "month" else date(selected_year, 1, 1)
    range_end = next_month if period == "month" else date(selected_year + 1, 1, 1)

    statement = select(AvailabilityBlock).where(
        func.lower(func.trim(AvailabilityBlock.reason)) == "collaboration",
        AvailabilityBlock.booking_date >= range_start.isoformat(),
        AvailabilityBlock.booking_date < range_end.isoformat(),
    )
    if space_id:
        statement = statement.where(AvailabilityBlock.space_id == space_id)
    blocks = list(
        db.scalars(
            statement.order_by(
                AvailabilityBlock.booking_date.desc(),
                AvailabilityBlock.start_time.desc(),
                AvailabilityBlock.id.desc(),
            )
        )
    )

    grouped: dict[str, dict[str, int | float | str]] = {}
    unique_names: set[str] = set()
    records = []
    spaces_by_id = {
        space.id: space for space in list_spaces(db, include_inactive=True)
    }
    for block in blocks:
        name = (block.collaboration_name or "").strip()
        display_name = name or "Details missing"
        group_key = name.casefold() if name else "__missing__"
        if name:
            unique_names.add(group_key)
        entry = grouped.setdefault(
            group_key,
            {"collaborator_name": display_name, "sessions": 0, "blocked_hours": 0.0},
        )
        entry["sessions"] = int(entry["sessions"]) + 1
        entry["blocked_hours"] = float(entry["blocked_hours"]) + block.duration_hours
        block_start = datetime.strptime(f"{block.booking_date} {block.start_time}", "%Y-%m-%d %H:%M")
        space = spaces_by_id.get(block.space_id)
        records.append(
            {
                "id": block.id,
                "space_id": block.space_id,
                "space_name": space.name if space else block.space_id,
                "booking_date": block.booking_date,
                "start_time": block.start_time,
                "end_time": (block_start + timedelta(hours=block.duration_hours)).strftime("%H:%M"),
                "duration_hours": block.duration_hours,
                "collaborator_name": name or None,
                "collaborator_contact": block.collaboration_contact,
                "collaborator_phone": block.collaboration_phone,
                "collaborator_email": block.collaboration_email,
                "collaboration_details": block.details or block.collaboration_details,
                "recorded_by": block.collaboration_recorded_by,
                "recorded_at": block.collaboration_recorded_at.isoformat() if block.collaboration_recorded_at else None,
                "details_missing": not bool(name),
            }
        )
    collaborators = [
        {
            **entry,
            "blocked_hours": round(float(entry["blocked_hours"]), 1),
        }
        for entry in sorted(
            grouped.values(),
            key=lambda item: (-float(item["blocked_hours"]), str(item["collaborator_name"]).casefold()),
        )
    ]
    return AdminCollaborationUsageResponse(
        period=period,
        month=selected_month if period == "month" else None,
        year=selected_year,
        total_hours=round(sum(block.duration_hours for block in blocks), 1),
        total_sessions=len(blocks),
        unique_collaborators=len(unique_names),
        collaborators=collaborators,
        records=records,
    )


def _booking_window(booking: Booking, timezone: ZoneInfo) -> tuple[datetime, datetime] | None:
    if not booking.booking_date or not booking.start_time or not booking.duration_hours:
        return None
    start = datetime.combine(
        date.fromisoformat(booking.booking_date),
        time.fromisoformat(booking.start_time),
        tzinfo=timezone,
    )
    return start, start + timedelta(hours=booking.duration_hours)


def _operational_alerts(db: Session, now: datetime) -> list[AdminAlertItem]:
    timezone = ZoneInfo(settings.studio_timezone)
    local_now = now.astimezone(timezone) if now.tzinfo else now.replace(tzinfo=timezone)
    relevant_dates = {local_now.date().isoformat(), (local_now.date() + timedelta(days=1)).isoformat()}
    bookings = list(
        db.scalars(
            select(Booking)
            .where(
                Booking.state == BookingState.CONFIRMED,
                Booking.booking_date.in_(relevant_dates),
            )
            .order_by(Booking.booking_date, Booking.start_time, Booking.id)
        )
    )
    windows = {
        booking.id: window
        for booking in bookings
        if (window := _booking_window(booking, timezone)) is not None
    }
    alerts: list[AdminAlertItem] = []
    for booking in bookings:
        window = windows.get(booking.id)
        if window is None:
            continue
        start, end = window
        space = get_space_by_id(booking.space_id, db, include_inactive=True)
        space_name = space.name if space else booking.space_id or "Studio"
        customer_name = booking.customer_name or "Customer"
        reference = f"YNF-{booking.id:06d}"
        end_time = end.strftime("%H:%M")
        seconds_to_start = (start - local_now).total_seconds()
        seconds_to_end = (end - local_now).total_seconds()

        if 0 <= seconds_to_start <= 15 * 60:
            minutes = max(0, ceil(seconds_to_start / 60))
            alerts.append(
                AdminAlertItem(
                    id=f"starts-{booking.id}-{booking.booking_date}-{booking.start_time}",
                    kind="starts_soon",
                    priority="urgent",
                    title=f"{space_name} starts in {minutes} min",
                    message=f"Prepare the studio for {customer_name}. Booking begins at {booking.start_time}.",
                    booking_id=booking.id,
                    reference=reference,
                    space_id=booking.space_id or "",
                    space_name=space_name,
                    booking_date=booking.booking_date,
                    start_time=booking.start_time,
                    end_time=end_time,
                    minutes_remaining=minutes,
                )
            )

        if start <= local_now < end and 0 <= seconds_to_end <= 15 * 60:
            minutes = max(0, ceil(seconds_to_end / 60))
            next_booking = next(
                (
                    candidate
                    for candidate in bookings
                    if candidate.space_id == booking.space_id
                    and candidate.id != booking.id
                    and windows.get(candidate.id)
                    and 0 <= (windows[candidate.id][0] - end).total_seconds() <= 30 * 60
                ),
                None,
            )
            next_note = (
                f" Next: {next_booking.customer_name or 'Customer'} at {next_booking.start_time}."
                if next_booking else ""
            )
            alerts.append(
                AdminAlertItem(
                    id=f"ends-{booking.id}-{booking.booking_date}-{end_time}",
                    kind="ends_soon",
                    priority="warning",
                    title=f"{space_name} ends in {minutes} min",
                    message=f"Begin wrap-up and reset the studio after {customer_name}.{next_note}",
                    booking_id=booking.id,
                    reference=reference,
                    space_id=booking.space_id or "",
                    space_name=space_name,
                    booking_date=booking.booking_date,
                    start_time=booking.start_time,
                    end_time=end_time,
                    minutes_remaining=minutes,
                )
            )
    return alerts


@router.get("/alerts", response_model=AdminAlertsResponse, dependencies=[Depends(require_admin)])
def admin_alerts(db: Session = Depends(get_db)) -> AdminAlertsResponse:
    now = datetime.now(ZoneInfo(settings.studio_timezone))
    rows = db.execute(
        select(AdminNotification, Booking)
        .join(Booking, Booking.id == AdminNotification.booking_id)
        .order_by(AdminNotification.created_at.desc())
        .limit(30)
    ).all()
    new_bookings: list[AdminAlertItem] = []
    for notification, booking in rows:
        window = _booking_window(booking, ZoneInfo(settings.studio_timezone))
        if window is None:
            continue
        start, end = window
        space = get_space_by_id(booking.space_id, db, include_inactive=True)
        space_name = space.name if space else booking.space_id or "Studio"
        is_payment_issue = notification.kind == "payment_issue"
        is_booking_request = notification.kind == "booking_request"
        is_booking_expired = notification.kind == "booking_expired"
        if is_payment_issue:
            title = f"Payment needs review · {space_name}"
            message = (
                "Payment was captured, but the studio could not be reserved. "
                "Review this booking and arrange a refund or contact the customer."
            )
        elif is_booking_expired:
            title = f"Booking request expired · {space_name}"
            message = (
                f"{booking.customer_name or 'Customer'} did not complete payment. "
                "The temporary hold expired and the studio slot was released."
            )
        elif is_booking_request:
            title = f"Booking request · {space_name}"
            message = (
                f"{booking.customer_name or 'Customer'} requested {booking.booking_date} at "
                f"{booking.start_time}; payment is pending and the slot is temporarily held."
            )
        else:
            title = f"New booking · {space_name}"
            message = (
                f"{booking.customer_name or 'Customer'} booked {booking.booking_date} at "
                f"{booking.start_time} for {booking.duration_hours:g} hour(s)."
            )
        new_bookings.append(
            AdminAlertItem(
                id=f"{notification.kind.replace('_', '-')}-{notification.id}",
                notification_id=notification.id,
                kind=notification.kind,
                priority="urgent" if is_payment_issue else "new",
                title=title,
                message=message,
                booking_id=booking.id,
                reference=f"YNF-{booking.id:06d}",
                space_id=booking.space_id or "",
                space_name=space_name,
                booking_date=booking.booking_date or "",
                start_time=booking.start_time or "",
                end_time=end.strftime("%H:%M"),
                created_at=f"{notification.created_at.isoformat()}Z",
                is_read=notification.read_at is not None,
            )
        )
    return AdminAlertsResponse(
        unread_count=sum(not alert.is_read for alert in new_bookings),
        new_bookings=new_bookings,
        operational=_operational_alerts(db, now),
        generated_at=now.isoformat(),
    )


@router.post("/alerts/{notification_id}/read", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require_admin)])
def admin_read_alert(notification_id: int, db: Session = Depends(get_db)) -> Response:
    notification = db.get(AdminNotification, notification_id)
    if notification is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alert not found.")
    notification.read_at = datetime.now(UTC).replace(tzinfo=None)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/alerts/read-all", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require_admin)])
def admin_read_all_alerts(db: Session = Depends(get_db)) -> Response:
    notifications = list(
        db.scalars(select(AdminNotification).where(AdminNotification.read_at.is_(None)))
    )
    read_at = datetime.now(UTC).replace(tzinfo=None)
    for notification in notifications:
        notification.read_at = read_at
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/bookings", response_model=list[AdminBookingResponse], dependencies=[Depends(require_admin)])
def admin_bookings(
    space_id: str | None = None,
    q: str | None = Query(default=None, max_length=120),
    booking_status: str | None = Query(default=None, alias="status"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
) -> list[AdminBookingResponse]:
    service = BookingApplicationService(db)
    if service.expire_stale_payment_holds():
        db.commit()
    statement = _filtered_booking_statement(space_id, q, booking_status, date_from, date_to)
    statement = statement.order_by(
        Booking.booking_date.desc().nulls_last(),
        Booking.start_time.desc().nulls_last(),
        Booking.id.desc(),
    ).limit(limit)
    return [_serialize_booking(booking, db) for booking in db.scalars(statement)]


@router.post(
    "/bookings/offline",
    response_model=AdminBookingResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_owner)],
)
def admin_create_offline_booking(
    payload: AdminOfflineBookingCreate,
    db: Session = Depends(get_db),
) -> AdminBookingResponse:
    space = get_space_by_id(payload.space_id, db, include_inactive=True)
    if space is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Studio space not found.")
    if payload.duration_hours > space.max_duration_hours:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Offline bookings for {space.name} can run for up to {space.max_duration_hours:g} hours.",
        )

    selected_purpose = next(
        (
            purpose
            for purpose in space.booking_purposes
            if purpose.casefold() == payload.purpose.strip().casefold()
        ),
        None,
    )
    if selected_purpose is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Please choose a valid booking purpose for this studio.",
        )

    requested_start, requested_end = interval_for(
        payload.booking_date,
        payload.start_time,
        payload.duration_hours,
    )
    business_start = datetime.combine(payload.booking_date, time.fromisoformat(space.opening_time))
    business_end = datetime.combine(payload.booking_date, time.fromisoformat(space.closing_time))
    if requested_start < business_start or requested_end > business_end:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"The booking must fit within {space.name}'s {space.opening_time} to {space.closing_time} hours.",
        )

    service = BookingApplicationService(db)
    studio_now = datetime.now(ZoneInfo(settings.studio_timezone)).replace(tzinfo=None)
    calendar_event_id: str | None = None
    booking: Booking | None = None
    try:
        with service.booking_creation_guard(payload.space_id, payload.booking_date):
            if overlapping_booking(
                db,
                payload.space_id,
                payload.booking_date,
                requested_start,
                requested_end,
            ):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="That studio already has a booking during the selected time.",
                )
            if overlapping_block(
                db,
                payload.space_id,
                payload.booking_date,
                requested_start,
                requested_end,
            ):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="That studio is blocked during the selected time.",
                )

            booking = Booking(
                phone_number=payload.phone_number.strip(),
                state=BookingState.CONFIRMED,
                space_id=payload.space_id,
                booking_date=payload.booking_date.isoformat(),
                start_time=payload.start_time.strftime("%H:%M"),
                duration_hours=payload.duration_hours,
                customer_name=payload.customer_name.strip(),
                customer_email=str(payload.customer_email),
                purpose=selected_purpose,
                terms_accepted=CURRENT_TERMS_VERSION,
                payment_mode=PaymentMode.PAY_AT_STUDIO,
            )
            if requested_start > studio_now and not service.calendar.is_available(booking, space=space):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="That time is unavailable in the studio calendar.",
                )

            db.add(booking)
            db.flush()
            db.add(
                PaymentRecord(
                    booking_id=booking.id,
                    mode=PaymentMode.PAY_AT_STUDIO,
                    amount=payload.total_amount,
                    status=PaymentStatus.PENDING,
                    payment_method=payload.payment_method,
                )
            )
            calendar_event_id = service.calendar.create_event(booking)
            booking.calendar_event_id = calendar_event_id
            db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception as error:
        db.rollback()
        if calendar_event_id:
            try:
                service.calendar.delete_event(calendar_event_id, payload.space_id)
            except Exception as cleanup_error:
                print(
                    "Offline booking calendar cleanup failed:",
                    {"event_id": calendar_event_id, "error": f"{type(cleanup_error).__name__}: {cleanup_error}"},
                )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The offline booking could not be created. Please try again.",
        ) from error

    if booking is None:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Booking creation failed.")
    db.refresh(booking)
    return _serialize_booking(booking, db)


@router.get("/bookings/export.csv", dependencies=[Depends(require_admin)])
def admin_export_bookings(
    space_id: str | None = None,
    q: str | None = Query(default=None, max_length=120),
    booking_status: str | None = Query(default=None, alias="status"),
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    db: Session = Depends(get_db),
) -> Response:
    service = BookingApplicationService(db)
    if service.expire_stale_payment_holds():
        db.commit()
    statement = _filtered_booking_statement(space_id, q, booking_status, date_from, date_to)
    bookings = list(db.scalars(statement.order_by(Booking.booking_date, Booking.start_time)))
    output = StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(
        [
            "Booking reference",
            "Booking status",
            "Payment status",
            "Studio",
            "Date",
            "Start time",
            "End time",
            "Duration hours",
            "Customer name",
            "Email",
            "Phone",
            "Purpose",
            "Payment flow",
            "Payment method",
            "Amount INR",
            "Amount paid INR",
            "Balance due INR",
            "Payment reference",
            "Payment history",
            "Created at UTC",
        ]
    )
    for booking in bookings:
        row = _serialize_booking(booking, db)
        writer.writerow(
            [
                row.reference,
                row.status,
                row.payment_status,
                _csv_safe(row.space_name),
                row.booking_date or "",
                row.start_time or "",
                row.end_time or "",
                row.duration_hours or "",
                _csv_safe(row.customer_name),
                _csv_safe(row.customer_email),
                _csv_safe(row.phone_number),
                _csv_safe(row.purpose),
                row.payment_mode or "",
                row.payment_method or "",
                row.total_amount,
                row.amount_paid,
                row.balance_due,
                _csv_safe(row.payment_reference),
                _csv_safe(
                    " | ".join(
                        f"{transaction.provider_reference or 'No reference'} (INR {transaction.amount})"
                        for transaction in row.payment_transactions
                    )
                ),
                row.created_at,
            ]
        )
    filename = f"ynotframez-bookings-{datetime.now(UTC).strftime('%Y%m%d')}.csv"
    return Response(
        content=f"\ufeff{output.getvalue()}",
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _filtered_booking_statement(
    space_id: str | None,
    q: str | None,
    booking_status: str | None,
    date_from: date | None,
    date_to: date | None,
):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The start date must be on or before the end date.",
        )
    statement = select(Booking)
    if space_id:
        statement = statement.where(Booking.space_id == space_id)
    if q:
        pattern = f"%{q.strip()}%"
        statement = statement.where(
            or_(
                Booking.customer_name.ilike(pattern),
                Booking.customer_email.ilike(pattern),
                Booking.phone_number.ilike(pattern),
            )
        )
    if booking_status:
        try:
            state = BookingState(booking_status)
        except ValueError as error:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown booking status.") from error
        statement = statement.where(Booking.state == state)
    if date_from:
        statement = statement.where(Booking.booking_date >= date_from.isoformat())
    if date_to:
        statement = statement.where(Booking.booking_date <= date_to.isoformat())
    return statement


@router.get(
    "/bookings/{booking_id}",
    response_model=AdminBookingResponse,
    dependencies=[Depends(require_admin)],
)
def admin_booking_detail(
    booking_id: int,
    db: Session = Depends(get_db),
) -> AdminBookingResponse:
    booking = db.get(Booking, booking_id)
    if booking is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")
    return _serialize_booking(booking, db)


@router.patch(
    "/bookings/{booking_id}",
    response_model=AdminBookingResponse,
    dependencies=[Depends(require_owner)],
)
def admin_update_booking(
    booking_id: int,
    payload: AdminBookingUpdate,
    db: Session = Depends(get_db),
) -> AdminBookingResponse:
    try:
        service = BookingApplicationService(db)
        with service.booking_creation_guard(payload.space_id, payload.booking_date):
            booking = db.get(Booking, booking_id, with_for_update=True)
            if booking is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")
            if booking.state != BookingState.CONFIRMED:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT, detail="Only confirmed bookings can be edited."
                )
            previous_space_id = booking.space_id
            studio_changed = previous_space_id != payload.space_id
            if studio_changed and (previous_space_id, payload.space_id) != ("standard_small", "premium_large"):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Studio downgrades are not allowed. Arena bookings must remain in Arena.",
                )
            target_space = get_space_by_id(payload.space_id, db, include_inactive=not studio_changed)
            if target_space is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Studio space not found.")

            original_duration = booking.duration_hours or 0
            extra_hours = payload.duration_hours - original_duration
            if extra_hours < 0:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT, detail="Booking duration can only be increased."
                )
            purpose = payload.purpose
            if purpose != booking.purpose:
                normalized_purpose = purpose.casefold()
                purpose = next(
                    (option for option in target_space.booking_purposes if option.casefold() == normalized_purpose),
                    None,
                )
                if purpose is None:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Please choose a valid booking purpose for this studio.",
                    )

            new_date = payload.booking_date.isoformat()
            new_time = payload.start_time.strftime("%H:%M")
            if studio_changed or extra_hours or new_date != booking.booking_date or new_time != booking.start_time:
                keeps_offline_half_hour = (
                    booking.payment_mode == PaymentMode.PAY_AT_STUDIO
                    and original_duration == payload.duration_hours == BOOKING_DURATION_INCREMENT_HOURS
                )
                available, message = service.check_availability(
                    AvailabilityRequest(
                        space_id=payload.space_id,
                        booking_date=payload.booking_date,
                        start_time=payload.start_time,
                        duration_hours=payload.duration_hours,
                    ),
                    exclude_booking_id=booking.id,
                    ignore_calendar_event_id=booking.calendar_event_id,
                    enforce_duration_limits=not keeps_offline_half_hour,
                    enforce_customer_date_window=False,
                    space=target_space,
                )
                if not available:
                    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=message)

            payment_record = service.payments.ensure(booking)
            booking.space_id = payload.space_id
            booking.booking_date = new_date
            booking.start_time = new_time
            booking.duration_hours = payload.duration_hours
            booking.customer_name = payload.customer_name
            booking.customer_email = str(payload.customer_email)
            booking.phone_number = payload.phone_number
            booking.purpose = purpose

            if studio_changed or extra_hours:
                new_amount = (
                    service.payments.amount_for(booking)
                    if studio_changed
                    else payment_record.amount + round(target_space.hourly_rate * extra_hours)
                )
                payment_record = service.payments.sync_pending_amount(booking, new_amount)
                if booking.payment_mode == PaymentMode.PAY_NOW:
                    if payment_record.status == PaymentStatus.PENDING:
                        service.prepare_online_payment(booking)
                    else:
                        booking.payment_link = None

            booking.calendar_event_id = service.calendar.update_event(booking, previous_space_id=previous_space_id)
            db.commit()
    except HTTPException:
        db.rollback()
        raise
    except PaymentLifecycleError as error:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    except Exception as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The booking could not be updated. Its original schedule and payment amount were retained.",
        ) from error
    db.refresh(booking)
    service.email.send_booking_updated(booking)
    return _serialize_booking(booking, db)

@router.post(
    "/bookings/{booking_id}/cancel",
    response_model=AdminBookingResponse,
    dependencies=[Depends(require_owner)],
)
def admin_cancel_booking(
    booking_id: int,
    db: Session = Depends(get_db),
) -> AdminBookingResponse:
    booking = db.get(Booking, booking_id)
    if booking is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")
    if booking.state != BookingState.CONFIRMED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only confirmed bookings can be cancelled.",
        )

    service = BookingApplicationService(db)
    service.payments.handle_cancellation(booking)
    booking.state = BookingState.CANCELLED
    booking.calendar_event_id = service.calendar.decline_event(booking)
    booking.payment_link = None
    service.email.send_booking_cancelled(booking)
    db.commit()
    db.refresh(booking)
    return _serialize_booking(booking, db)


@router.post(
    "/bookings/{booking_id}/payment",
    response_model=AdminBookingResponse,
    dependencies=[Depends(require_owner)],
)
def admin_update_payment(
    booking_id: int,
    payload: AdminPaymentUpdate,
    db: Session = Depends(get_db),
) -> AdminBookingResponse:
    booking = db.get(Booking, booking_id)
    if booking is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")
    service = BookingApplicationService(db)
    payments = service.payments
    try:
        if payload.status == PaymentStatus.PAID:
            payment_mode = booking.payment_mode or PaymentMode.PAY_AT_STUDIO
            if payload.payment_method not in ADMIN_PAYMENT_METHODS_BY_MODE[payment_mode.value]:
                raise PaymentLifecycleError(
                    "Choose a payment method available for this booking's payment flow."
                )
            if booking.state == BookingState.PAYMENT_PENDING:
                service.confirm_paid_booking(
                    booking,
                    payload.provider_reference,
                    payment_method=payload.payment_method,
                    amount=payload.amount,
                )
            elif booking.state == BookingState.CONFIRMED:
                payments.mark_paid(
                    booking,
                    payload.provider_reference,
                    payment_method=payload.payment_method,
                    amount=payload.amount,
                )
            else:
                raise PaymentLifecycleError("Only a pending or confirmed booking can be marked as paid.")
        else:
            payments.mark_refunded(booking, payload.provider_reference)
    except (PaymentLifecycleError, BookingUnavailableError, ValueError) as error:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    db.commit()
    db.refresh(booking)
    return _serialize_booking(booking, db)

@router.get(
    "/availability",
    response_model=AdminDayAvailabilityResponse,
    dependencies=[Depends(require_admin)],
)
def admin_availability(
    space_id: str = Query(...),
    booking_date: date = Query(...),
    db: Session = Depends(get_db),
    exclude_booking_id: int | None = None,
) -> AdminDayAvailabilityResponse:
    space = get_space_by_id(space_id, db, include_inactive=True)
    if space is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Studio space not found.")

    editing_booking = db.get(Booking, exclude_booking_id) if exclude_booking_id is not None else None
    if exclude_booking_id is not None and editing_booking is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found.")
    day = BookingApplicationService(db).get_day_availability(
        space_id,
        booking_date,
        exclude_booking_id=exclude_booking_id,
        ignore_calendar_event_id=editing_booking.calendar_event_id if editing_booking else None,
    )
    bookings = list(
        db.scalars(
            select(Booking).where(
                Booking.space_id == space_id,
                Booking.booking_date == booking_date.isoformat(),
                Booking.state.in_([BookingState.CONFIRMED, BookingState.PAYMENT_PENDING]),
            )
        )
    )
    hold_cutoff = datetime.now(UTC).replace(tzinfo=None) - timedelta(
        minutes=settings.razorpay_payment_hold_minutes
    )
    bookings = [
        booking
        for booking in bookings
        if booking.id != exclude_booking_id
        and (booking.state == BookingState.CONFIRMED or booking.updated_at >= hold_cutoff)
    ]
    blocks = list(
        db.scalars(
            select(AvailabilityBlock).where(
                AvailabilityBlock.space_id == space_id,
                AvailabilityBlock.booking_date == booking_date.isoformat(),
            )
        )
    )

    slots: list[AdminAvailabilitySlotResponse] = []
    for base_slot in day.slots:
        slot_start = datetime.combine(booking_date, time.fromisoformat(base_slot.start_time))
        slot_end = datetime.combine(booking_date, time.fromisoformat(base_slot.end_time))
        booking = _booking_overlapping_slot(bookings, booking_date, slot_start, slot_end)
        block = _block_overlapping_slot(blocks, booking_date, slot_start, slot_end)
        slots.append(
            AdminAvailabilitySlotResponse(
                start_time=base_slot.start_time,
                end_time=base_slot.end_time,
                status="booked" if booking else "blocked" if block else base_slot.status,
                booking_id=booking.id if booking else None,
                booking_reference=f"YNF-{booking.id:06d}" if booking else None,
                customer_name=booking.customer_name if booking else None,
                block_id=block.id if block else None,
                reason=block.reason if block else None,
                details=(block.details or block.collaboration_details) if block else None,
                collaboration_name=block.collaboration_name if block else None,
            )
        )

    return AdminDayAvailabilityResponse(
        space_id=space.id,
        space_name=space.name,
        booking_date=booking_date.isoformat(),
        opening_time=day.opening_time,
        closing_time=day.closing_time,
        slots=slots,
    )


@router.post(
    "/availability/blocks",
    response_model=AdminAvailabilityBlockResponse,
    status_code=status.HTTP_201_CREATED,
)
def admin_create_availability_block(
    payload: AdminAvailabilityBlockCreate,
    db: Session = Depends(get_db),
    user: AdminUser = Depends(require_admin),
) -> AdminAvailabilityBlockResponse:
    space = get_space_by_id(payload.space_id, db, include_inactive=True)
    if space is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Studio space not found.")

    requested_start, requested_end = interval_for(
        payload.booking_date,
        payload.start_time,
        payload.duration_hours,
    )
    business_start = datetime.combine(payload.booking_date, time.fromisoformat(space.opening_time))
    business_end = datetime.combine(payload.booking_date, time.fromisoformat(space.closing_time))
    studio_now = datetime.now(ZoneInfo(settings.studio_timezone)).replace(tzinfo=None)
    if requested_start <= studio_now and user.role != OWNER_ROLE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the owner can record past studio blocks.",
        )
    if requested_start < business_start or requested_end > business_end:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Blocks must be within studio hours ({business_start:%H:%M} to {business_end:%H:%M}).",
        )
    service = BookingApplicationService(db)
    with service.booking_creation_guard(payload.space_id, payload.booking_date):
        if overlapping_booking(
            db,
            payload.space_id,
            payload.booking_date,
            requested_start,
            requested_end,
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A booking or active payment hold already occupies part of that time.",
            )
        if overlapping_block(
            db,
            payload.space_id,
            payload.booking_date,
            requested_start,
            requested_end,
        ):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="That time is already blocked.")

        block = AvailabilityBlock(
            space_id=payload.space_id,
            booking_date=payload.booking_date.isoformat(),
            start_time=payload.start_time.strftime("%H:%M"),
            duration_hours=payload.duration_hours,
            reason=payload.reason.strip() or "Owner blocked",
            details=payload.details,
            collaboration_name=payload.collaboration_name,
            collaboration_contact=payload.collaboration_contact,
            collaboration_phone=payload.collaboration_phone,
            collaboration_email=payload.collaboration_email,
            collaboration_recorded_by=user.username if payload.collaboration_name else None,
            collaboration_recorded_at=utc_now() if payload.collaboration_name else None,
        )
        created_event_id: str | None = None
        try:
            db.add(block)
            db.flush()
            created_event_id = service.calendar.create_availability_block_event(block)
            block.calendar_event_id = created_event_id
            db.commit()
        except Exception as error:
            db.rollback()
            if created_event_id:
                try:
                    service.calendar.delete_event(created_event_id, payload.space_id)
                except Exception as cleanup_error:
                    print(
                        "Availability block calendar cleanup failed:",
                        {"event_id": created_event_id, "error": str(cleanup_error)},
                    )
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="The studio block could not be added to Google Calendar, so it was not saved.",
            ) from error
        db.refresh(block)
    return _serialize_availability_block(block)


@router.delete(
    "/availability/blocks/{block_id}/slot",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_admin)],
)
def admin_delete_availability_block_slot(
    block_id: int,
    start_time: time = Query(...),
    db: Session = Depends(get_db),
) -> Response:
    if start_time.minute not in {0, 30} or start_time.second or start_time.microsecond:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Start time must be on the hour or half hour.",
        )

    block = db.get(AvailabilityBlock, block_id)
    if block is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Availability block not found.")

    booking_date = date.fromisoformat(block.booking_date)
    service = BookingApplicationService(db)
    with service.booking_creation_guard(block.space_id, booking_date):
        block = db.get(AvailabilityBlock, block_id)
        if block is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Availability block not found.")

        block_start, block_end = interval_for(
            booking_date,
            time.fromisoformat(block.start_time),
            block.duration_hours,
        )
        slot_start = datetime.combine(booking_date, start_time)
        slot_end = slot_start + timedelta(minutes=30)
        if slot_start < block_start or slot_end > block_end:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="That half-hour does not belong to this availability block.",
            )

        left_hours = (slot_start - block_start).total_seconds() / 3600
        right_hours = (block_end - slot_end).total_seconds() / 3600
        created_event_ids: list[str] = []
        deleted_event = False
        original_event_id = block.calendar_event_id
        try:
            if left_hours == 0 and right_hours == 0:
                service.calendar.delete_availability_block_event(block)
                deleted_event = bool(block.calendar_event_id)
                db.delete(block)
            elif left_hours == 0:
                block.start_time = slot_end.strftime("%H:%M")
                block.duration_hours = right_hours
                updated_event_id = service.calendar.update_availability_block_event(block)
                if updated_event_id != original_event_id:
                    created_event_ids.append(updated_event_id)
                block.calendar_event_id = updated_event_id
            elif right_hours == 0:
                block.duration_hours = left_hours
                updated_event_id = service.calendar.update_availability_block_event(block)
                if updated_event_id != original_event_id:
                    created_event_ids.append(updated_event_id)
                block.calendar_event_id = updated_event_id
            else:
                block.duration_hours = left_hours
                right_block = AvailabilityBlock(
                    space_id=block.space_id,
                    booking_date=block.booking_date,
                    start_time=slot_end.strftime("%H:%M"),
                    duration_hours=right_hours,
                    reason=block.reason,
                    details=block.details,
                    collaboration_name=block.collaboration_name,
                    collaboration_contact=block.collaboration_contact,
                    collaboration_phone=block.collaboration_phone,
                    collaboration_email=block.collaboration_email,
                    collaboration_details=block.collaboration_details,
                    collaboration_recorded_by=block.collaboration_recorded_by,
                    collaboration_recorded_at=block.collaboration_recorded_at,
                )
                db.add(right_block)
                db.flush()
                right_event_id = service.calendar.create_availability_block_event(right_block)
                created_event_ids.append(right_event_id)
                right_block.calendar_event_id = right_event_id
                updated_event_id = service.calendar.update_availability_block_event(block)
                if updated_event_id != original_event_id:
                    created_event_ids.append(updated_event_id)
                block.calendar_event_id = updated_event_id
            db.commit()
        except Exception as error:
            db.rollback()
            for event_id in created_event_ids:
                try:
                    service.calendar.delete_event(event_id, block.space_id)
                except Exception as cleanup_error:
                    print(
                        "Availability block split cleanup failed:",
                        {"event_id": event_id, "error": str(cleanup_error)},
                    )
            if deleted_event:
                restored = db.get(AvailabilityBlock, block_id)
                if restored is not None:
                    try:
                        restored.calendar_event_id = service.calendar.create_availability_block_event(restored)
                        db.commit()
                    except Exception as restore_error:
                        db.rollback()
                        print(
                            "Availability block calendar restore failed:",
                            {"block_id": block_id, "error": str(restore_error)},
                        )
            elif original_event_id and not original_event_id.startswith("gcal_stub_"):
                restored = db.get(AvailabilityBlock, block_id)
                if restored is not None:
                    try:
                        service.calendar.update_availability_block_event(restored)
                    except Exception as restore_error:
                        print(
                            "Availability block calendar restore failed:",
                            {"block_id": block_id, "error": str(restore_error)},
                        )
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="The studio block could not be updated in Google Calendar.",
            ) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/availability/blocks/{block_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_admin)],
)
def admin_delete_availability_block(
    block_id: int,
    db: Session = Depends(get_db),
) -> Response:
    block = db.get(AvailabilityBlock, block_id)
    if block is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Availability block not found.")
    service = BookingApplicationService(db)
    deleted_event = bool(block.calendar_event_id)
    try:
        service.calendar.delete_availability_block_event(block)
        db.delete(block)
        db.commit()
    except Exception as error:
        db.rollback()
        if deleted_event:
            restored = db.get(AvailabilityBlock, block_id)
            if restored is not None:
                try:
                    restored.calendar_event_id = service.calendar.create_availability_block_event(restored)
                    db.commit()
                except Exception as restore_error:
                    db.rollback()
                    print(
                        "Availability block calendar restore failed:",
                        {"block_id": block_id, "error": str(restore_error)},
                    )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The studio block could not be removed from Google Calendar.",
        ) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch(
    "/availability/blocks/{block_id}/collaboration",
    response_model=AdminAvailabilityBlockResponse,
)
def admin_update_collaboration_details(
    block_id: int,
    payload: AdminCollaborationDetailsUpdate,
    db: Session = Depends(get_db),
    owner: AdminUser = Depends(require_owner),
) -> AdminAvailabilityBlockResponse:
    block = db.get(AvailabilityBlock, block_id)
    if block is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Availability block not found.")
    if (block.reason or "").strip().casefold() != "collaboration":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Collaboration details can only be added to Collaboration blocks.",
        )

    block.collaboration_name = payload.collaboration_name
    for field in ("collaboration_contact", "collaboration_phone", "collaboration_email"):
        if field in payload.model_fields_set:
            setattr(block, field, getattr(payload, field))
    block.details = payload.collaboration_details
    block.collaboration_recorded_by = owner.username
    block.collaboration_recorded_at = utc_now()
    try:
        event_id = BookingApplicationService(db).calendar.update_availability_block_event(block)
        block.calendar_event_id = event_id
        db.commit()
    except Exception as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The collaboration details could not be updated in Google Calendar, so they were not saved.",
        ) from error
    db.refresh(block)
    return _serialize_availability_block(block)


def _serialize_booking(booking: Booking, db: Session) -> AdminBookingResponse:
    end_time = None
    if booking.booking_date and booking.start_time and booking.duration_hours:
        start = datetime.strptime(f"{booking.booking_date} {booking.start_time}", "%Y-%m-%d %H:%M")
        end_time = (start + timedelta(hours=booking.duration_hours)).strftime("%H:%M")
    space = get_space_by_id(booking.space_id, db, include_inactive=True)
    payment_service = PaymentService(db)
    payment = payment_service.get(booking.id)
    transactions = payment_service.transactions(booking.id)
    inferred_payment_status = (
        PaymentStatus.VOID
        if booking.state in {BookingState.CANCELLED, BookingState.EXPIRED}
        else PaymentStatus.PENDING
    )
    total_amount = payment.amount if payment else _booking_amount(booking, db)
    amount_paid = payment_service.net_received(booking.id) if payment else 0
    balance_due = (
        max(0, total_amount - payment_service.payment_total(booking.id))
        if booking.state == BookingState.CONFIRMED
        and (payment is None or payment.status not in {PaymentStatus.REFUND_DUE, PaymentStatus.REFUNDED, PaymentStatus.VOID})
        else 0
    )
    return AdminBookingResponse(
        id=booking.id,
        reference=f"YNF-{booking.id:06d}",
        status=booking.state.value,
        space_id=booking.space_id,
        space_name=space.name if space else booking.space_id or "Not selected",
        booking_date=booking.booking_date,
        start_time=booking.start_time,
        end_time=end_time,
        duration_hours=booking.duration_hours,
        customer_name=booking.customer_name,
        customer_email=booking.customer_email,
        phone_number=booking.phone_number,
        purpose=booking.purpose,
        terms_accepted=booking.terms_accepted,
        payment_mode=booking.payment_mode.value if booking.payment_mode else None,
        payment_method=payment.payment_method if payment else None,
        payment_status=(payment.status if payment else inferred_payment_status).value,
        payment_reference=payment.provider_reference if payment else None,
        total_amount=total_amount,
        amount_paid=amount_paid,
        balance_due=balance_due,
        payment_transactions=[
            {
                "id": transaction.id,
                "transaction_type": transaction.transaction_type.value,
                "amount": transaction.amount,
                "payment_mode": transaction.mode.value,
                "payment_method": transaction.payment_method,
                "provider_reference": transaction.provider_reference,
                "occurred_at": transaction.occurred_at.isoformat(),
            }
            for transaction in transactions
        ],
        created_at=booking.created_at.isoformat(),
    )


def _serialize_availability_block(block: AvailabilityBlock) -> AdminAvailabilityBlockResponse:
    start = datetime.strptime(f"{block.booking_date} {block.start_time}", "%Y-%m-%d %H:%M")
    return AdminAvailabilityBlockResponse(
        id=block.id,
        space_id=block.space_id,
        booking_date=block.booking_date,
        start_time=block.start_time,
        end_time=(start + timedelta(hours=block.duration_hours)).strftime("%H:%M"),
        duration_hours=block.duration_hours,
        reason=block.reason,
        details=block.details or block.collaboration_details,
        collaboration_name=block.collaboration_name,
        collaboration_contact=block.collaboration_contact,
        collaboration_phone=block.collaboration_phone,
        collaboration_email=block.collaboration_email,
        collaboration_details=(block.details or block.collaboration_details) if block.collaboration_name else None,
        collaboration_recorded_by=block.collaboration_recorded_by,
        collaboration_recorded_at=(
            block.collaboration_recorded_at.isoformat() if block.collaboration_recorded_at else None
        ),
    )


def _booking_overlapping_slot(
    bookings: list[Booking],
    booking_date: date,
    slot_start: datetime,
    slot_end: datetime,
) -> Booking | None:
    for booking in bookings:
        if not booking.start_time or not booking.duration_hours:
            continue
        booking_start, booking_end = interval_for(
            booking_date,
            time.fromisoformat(booking.start_time),
            booking.duration_hours,
        )
        if intervals_overlap(slot_start, slot_end, booking_start, booking_end):
            return booking
    return None


def _block_overlapping_slot(
    blocks: list[AvailabilityBlock],
    booking_date: date,
    slot_start: datetime,
    slot_end: datetime,
) -> AvailabilityBlock | None:
    for block in blocks:
        block_start, block_end = interval_for(
            booking_date,
            time.fromisoformat(block.start_time),
            block.duration_hours,
        )
        if intervals_overlap(slot_start, slot_end, block_start, block_end):
            return block
    return None


def _booking_amount(booking: Booking, db: Session | None = None) -> int:
    space = get_space_by_id(booking.space_id, db, include_inactive=True)
    return int(round((space.hourly_rate if space else 0) * (booking.duration_hours or 0)))


def _serialize_studio(studio: StudioSetting, db: Session) -> AdminStudioResponse:
    def items(value: str) -> list[str]:
        try:
            parsed = json.loads(value)
        except (TypeError, json.JSONDecodeError):
            return []
        return [str(item) for item in parsed]

    return AdminStudioResponse(
        id=studio.id,
        slug=studio.slug,
        name=studio.name,
        short_description=studio.short_description,
        brochure=studio.brochure,
        rules=studio.rules,
        hourly_rate=studio.hourly_rate,
        capacity=studio.capacity,
        dimensions=studio.dimensions,
        equipment=items(studio.equipment_json),
        amenities=items(studio.amenities_json),
        cover_image=studio.cover_image,
        opening_time=studio.opening_time,
        closing_time=studio.closing_time,
        min_duration_hours=studio.min_duration_hours,
        max_duration_hours=studio.max_duration_hours,
        is_active=studio.is_active,
        booking_purposes=list(
            db.scalars(
                select(StudioPurposeOption.label)
                .where(StudioPurposeOption.space_id == studio.id)
                .order_by(StudioPurposeOption.sort_order, StudioPurposeOption.id)
            )
        ),
    )


def _csv_safe(value: object | None) -> str:
    text = "" if value is None else str(value)
    if text.startswith(("=", "+", "-", "@")):
        return f"'{text}"
    return text
