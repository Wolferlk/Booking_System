'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import { isPlaceholderFileHandler } from '@/lib/file-handler-placeholder'
import {
  Users, Plane, Hotel, MapPin, FileText, CreditCard,
  AlertCircle, Clock, Loader2, Save,
  ChevronRight, Calendar, TrendingUp, Ticket,
  Phone, Shield, Edit2, UserCheck, MessageCircle, Send, Plus, Trash2, Mail, Copy,
  FlaskConical, Globe, Sparkles, PlaneLanding,
  History, ChevronDown, RotateCcw, Wand2, ShieldCheck, Headphones, ListChecks,
  Zap, LayoutGrid, Megaphone, Moon, AlertTriangle,
} from 'lucide-react'
import Header from '@/components/layout/header'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui/badge'
import Button from '@/components/ui/button'
import Modal from '@/components/ui/modal'
import VerificationModal from '@/components/security/verification-modal'
import { formatDate, formatDateTime, formatCurrency, getDaysUntilTrip, readApiResponse, cn } from '@/lib/utils'
import { CountryFlag, FlagByCode } from '@/components/ui/country-flag'
import { countryLabel, type OperationCountry } from '@/lib/country-detection'
import { getAvailableTransitions, STATUS_LABELS } from '@/lib/state-machine'
import type { UserRole, BookingStatus } from '@prisma/client'
import Link from 'next/link'
import WhatsAppMiniChat from '@/components/bookings/whatsapp-mini-chat'
import { CancellationRecoveryPanel, FullCancelButton } from '@/components/bookings/cancellation-actions'
import BookingQCPanel from '@/components/bookings/booking-qc-panel'
import SectionNav from '@/components/bookings/section-nav'
import OneDriveFiles from '@/components/bookings/onedrive-files'
import DetailedPnlPanel from '@/components/bookings/detailed-pnl-panel'
import InvoicePaymentPanel from '@/components/bookings/invoice-payment-panel'
import TestBookingBanner from '@/components/bookings/test-booking-banner'
import AgendaAmendmentAlert from '@/components/agenda/agenda-amendment-alert'
import PrecheckPanel from '@/components/bookings/precheck-panel'
import ReconfirmDelayPanel from '@/components/bookings/reconfirm-delay-panel'
import OneDriveFolderPicker from '@/components/bookings/onedrive-folder-picker'
import CloudFilePicker, { type CloudFile } from '@/components/shared/cloud-file-picker'
import TravellerExperiencePanel from '@/components/bookings/traveller-experience-panel'
import BookingCallTranscripts from '@/components/bookings/booking-call-transcripts'
import AICallsFeedbackModal from '@/components/bookings/ai-calls-feedback-modal'
import { IntlPhoneInput, SameAsPhoneChip, ContactReachStrip } from '@/components/bookings/intl-phone-input'
import { GuestExtraNumbersEditor, GuestExtraNumbersList, useGuestExtraNumbers } from '@/components/bookings/guest-extra-numbers'
import { AgentRouteCard } from '@/components/bookings/agent-route-card'
import { checkPhone, guessCountry, phoneProblem } from '@/lib/phone-intl'
import GuestWhatsAppHero from '@/components/bookings/guest-whatsapp-hero'
import GuestAutopilot from '@/components/bookings/guest-autopilot'
import SectionLogsButton from '@/components/logs/section-logs-button'
import CustomerWhatsappPanel from '@/components/bookings/customer-whatsapp-panel'
import { usePassengerNotes, SpecialChip, SpecialCountChip, SpecialNoteBlock } from '@/components/bookings/passenger-special-note'
import AiAutofillModal from '@/components/bookings/ai-autofill-modal'
import {
  useDataGuard, SectionLockButton, LockedStrip, FlightOriginTag, FlightRestoreButton, FlightRestoreModal,
} from '@/components/bookings/data-guard'
import { LOCK_SECTION_LABELS, type LockSection } from '@/lib/data-protection'
import AppleSystemActions from '@/components/bookings/applesystem-actions'
import B2cUpdateActions from '@/components/bookings/b2c-update-actions'
import RaiseIssueButton from '@/components/alert-mail/raise-issue-button'
import B2cAmendmentAttention from '@/components/bookings/b2c-amendment-attention'
import AsHeldAmendment from '@/components/bookings/as-held-amendment'
import B2cFileHandlerHint from '@/components/bookings/b2c-file-handler-hint'
import { B2cQuoteAgentCard, B2cQuoteAgentName, useB2cQuoteAgent } from '@/components/bookings/b2c-quote-agent'
import B2cVersionPanel, { type AmendedNumber, type VersionViewState } from '@/components/bookings/b2c-version-panel'
import B2cOrderPanel from '@/components/bookings/b2c-order-panel'
import B2cFlowPanel from '@/components/bookings/b2c-flow-panel'
import B2cAccountsPnlPanel from '@/components/bookings/b2c-accounts-pnl-panel'
import { hasPermission } from '@/lib/rbac'
import QcFastTrack from '@/components/bookings/qc-fast-track'
import { buildEmergencyContactsBlock } from '@/lib/emergency-contacts'
import LogoSpinner from '@/components/shared/logo-spinner'
// Shared with the pre-checking engine, so the badge here and the queue's
// "optional" treatment can never disagree.
import { isOwnArrangement } from '@/lib/own-arrangement'
// Hotel Only — one flag that waives seven modules on this page. The rules live
// in the lib so this page, the reports and the ops board all read the same list.
import { isHotelOnlyBooking, HOTEL_ONLY_WAIVED } from '@/lib/hotel-only'
import {
  HotelOnlyBanner, HotelOnlyButton, HotelOnlyChip,
} from '@/components/bookings/hotel-only-control'
// Flight Only — the mirror mark: air tickets and nothing else (hotels waived too).
import { isFlightOnlyBooking, opsWaives, FLIGHT_ONLY_WAIVED, type OpsModule } from '@/lib/flight-only'
import {
  FlightOnlyBanner, FlightOnlyButton, FlightOnlyChip,
} from '@/components/bookings/flight-only-control'
// Activity Only — activities, no hotels or flights (only those two are waived).
import { isActivityOnlyBooking, activityOnlyWaives } from '@/lib/activity-only'
import {
  ActivityOnlyBanner, ActivityOnlyButton, ActivityOnlyChip,
} from '@/components/bookings/activity-only-control'
import LastMinuteBadge from '@/components/bookings/last-minute-badge'
import BookingOriginChip from '@/components/bookings/booking-origin-chip'
import TripJourneyPanel from '@/components/journey/trip-journey-panel'
import { qcPassFromJourney, type TripJourney } from '@/lib/trip-journey'
import JourneyMap from '@/components/bookings/journey-map'
import DriverBriefModal from '@/components/bookings/driver-brief-modal'
import BookingVehicleCard from '@/components/bookings/booking-vehicle-card'
import MailBoxModal from '@/components/bookings/mail-box-modal'
import VnChecklistModal from '@/components/bookings/vn-checklist-modal'
import VnSheetChecklistPanel from '@/components/bookings/vn-sheet-checklist-panel'
import { canViewChecklist } from '@/lib/vn-checklist/shared'
import { canManageMailbox, canUseMailbox } from '@/lib/mailbox/access'
import FoldPanel from '@/components/bookings/fold-panel'
import LeadGuestCard from '@/components/bookings/lead-guest-card'
import { useBookingTheme, ThemeSwitch } from '@/components/bookings/booking-theme'
import { ClipboardCheck, PhoneCall, AudioLines } from 'lucide-react'
// Light / dark mode for this page — both only apply under `html.bk-dark`.
import './booking-dark.generated.css'
import './booking-theme.css'
import { BookingOriginBadge, useBookingOrigins } from '@/components/bookings/booking-sales-source'

/**
 * Who holds the hotel reservation — the guest/agent, or us.
 *
 * Explicit on every stay the operator touches, because the fallback is a text
 * heuristic over the hotel name (see `isOwnArrangement`): a blank or "TBA"
 * property silently reads as own-arrangement, which is right until someone
 * fills the name in. Making the choice part of the edit form turns that guess
 * into a stored answer, and the answer drives whether pre-checking at D-10 is
 * required for the stay.
 */
function ArrangementPicker({ value, onChange }: {
  value: boolean | null
  onChange: (v: boolean) => void
}) {
  const opts: { own: boolean; label: string; Icon: typeof Hotel; on: string }[] = [
    { own: false, label: 'Company Arranged', Icon: Hotel,  on: 'bg-emerald-50 text-emerald-700 border-emerald-300 ring-1 ring-emerald-200' },
    { own: true,  label: 'Own Arrangement',  Icon: Shield, on: 'bg-amber-50 text-amber-700 border-amber-300 ring-1 ring-amber-200' },
  ]
  return (
    <div>
      <label className="form-label">Arranged By *</label>
      <div className="flex gap-2">
        {opts.map(({ own, label, Icon, on }) => (
          <button
            key={label}
            type="button"
            onClick={() => onChange(own)}
            className={cn(
              'flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors',
              value === own ? on : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50',
            )}
          >
            <Icon className="w-3.5 h-3.5" /> {label}
          </button>
        ))}
      </div>
      {value === null && (
        <p className="text-[11px] text-amber-600 mt-1">Select who holds this reservation.</p>
      )}
    </div>
  )
}

/** Shapes returned by the three `/extract` endpoints behind the AI Auto-fill popups. */
type ExtractedFlight = {
  flightNo: string; date: string; fromApt: string; depTime: string
  toApt: string; arrTime: string; airline: string; notes: string
}
type ExtractedPassenger = {
  name: string; type: string; age: number | string | null
  passport: string; nationality: string; contact: string
}
type ExtractedAccommodation = {
  hotel: string; city: string; checkIn: string; checkOut: string
  roomType: string; mealType: string; contact: string; address: string
  ownArrangement?: boolean
}

/**
 * The "Package Details & Notes" card, in display order.
 *
 * `fromApi` marks the four AppleSystem actually sends (see `as-booking-map.ts`).
 * Editing one of those is what a later "Fetch Data from API" has to ask about
 * before overwriting — the marks and the prompt live in
 * `src/lib/booking-field-edits.ts`. The other six exist only in this system, so
 * a sync has no opinion about them and never touches them.
 */
const PACKAGE_NOTE_FIELDS: { key: string; label: string; fromApi?: boolean }[] = [
  { key: 'valueAddedServices', label: 'Value Added Services',       fromApi: true },
  { key: 'packageIncludes',    label: 'Above Package Includes',     fromApi: true },
  { key: 'packageExcludes',    label: 'The Above Package Excludes', fromApi: true },
  { key: 'terms',              label: 'Terms & Conditions',         fromApi: true },
  { key: 'exclusions',         label: 'Exclusions' },
  { key: 'policyNotes',        label: 'Policy Notes' },
  { key: 'importantNotes',     label: 'Important Notes' },
  { key: 'tips',               label: 'Tips' },
  { key: 'otherNote',          label: 'Other Note' },
  { key: 'clientRequest',      label: 'Client Request' },
]

/** Pre-filled reason when the file handler cancels without typing their own. */
const DEFAULT_CANCEL_REASON = 'File handler cancelled this booking'

/** Roles allowed to cancel — kept in step with the cancel API route. */
// Kept in step with the role check in `api/bookings/[ref]/cancel/route.ts`.
// A cancellation raised here still needs Accounts to approve it — the booking
// goes to PENDING_CANCELLATION, not straight to CANCELLED.
const CAN_CANCEL_ROLES: string[] = ['BT_USER', 'TE_USER', 'GT_VN_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

export default function BookingDetailPage() {
  const { ref } = useParams<{ ref: string }>()
  const router = useRouter()
  // Booking source: Apple New AI System / Old Apple System, or the Aahaas channel.
  const { origins: bookingOrigins, loading: bookingOriginLoading } = useBookingOrigins(ref ? [ref] : [])
  const { data: session } = useSession()
  const role = (session?.user?.role ?? '') as UserRole
  // Each user's own light/dark choice for this page.
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null
  const { theme, toggle: toggleTheme } = useBookingTheme(userId)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [booking, setBooking] = useState<any>(null)
  // The agent on the TravelQuoteGPT quotation (B2C bookings only) — shown, never saved.
  const quoteAgent = useB2cQuoteAgent(ref, !!(booking as any)?.isB2c)
  const [loading, setLoading] = useState(true)
  // Aahaas B2C store versions: an older version replaced by a newer booking is
  // blurred and locked under its banner (peek lifts the blur, never the lock).
  const [versionState, setVersionState] = useState<VersionViewState>(null)
  const [amended, setAmended] = useState<AmendedNumber | null>(null)
  const [versionPeek, setVersionPeek] = useState(false)
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [changeModal, setChangeModal] = useState(false)
  const [cancelModal, setCancelModal] = useState(false)
  const [note, setNote] = useState('')
  const [cancelReason, setCancelReason] = useState('')
  // Cancellation fee lines entered on the request form — { note, amount } as strings for the inputs.
  const [cancelFees, setCancelFees] = useState<{ note: string; amount: string }[]>([{ note: '', amount: '' }])
  // Set once the cancellation form is filled in and the user has asked to go
  // ahead — holds the payload while the emailed code is being confirmed. The
  // booking is untouched until that code comes back.
  const [cancelVerify, setCancelVerify] = useState<{ reason: string; fees: { note: string; amount: number }[] } | null>(null)
  const [deleteVerify, setDeleteVerify] = useState(false)
  const [pendingAction, setPendingAction] = useState<string>('')
  const [editAccomModal, setEditAccomModal] = useState(false)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [accomEdits, setAccomEdits] = useState<Record<string, any>>({})
  const [deletedAccomIds, setDeletedAccomIds] = useState<string[]>([])
  const [newAccoms, setNewAccoms] = useState<{ city: string; hotel: string; checkIn: string; checkOut: string; roomType: string; mealType: string; contact: string; address: string; ownArrangement: boolean | null }[]>([])
  const [savingAccom, setSavingAccom] = useState(false)
  const [editPassengerModal, setEditPassengerModal] = useState(false)
  const [passengerEditList, setPassengerEditList] = useState<PassengerEditRow[]>([])
  const [savingPassengers, setSavingPassengers] = useState(false)
  const [editBookingModal, setEditBookingModal] = useState(false)
  const [bookingForm, setBookingForm] = useState({
    agent: '', fileHandler: '', agentBookingId: '',
    arrivalDate: '', departureDate: '',
    paxAdults: '2', paxChildren: '0', paxInfants: '0',
    quotedTotal: '', currency: 'USD',
    terms: '', exclusions: '', policyNotes: '', amendmentNote: '',
    valueAddedServices: '', packageIncludes: '', packageExcludes: '',
    importantNotes: '', tips: '', otherNote: '', clientRequest: '',
  })
  const [savingBooking, setSavingBooking] = useState(false)

  type FlightEntry = {
    _key: string; _isNew: boolean; _deleted: boolean
    id: string; flightNo: string; date: string
    fromApt: string; depTime: string; toApt: string; arrTime: string
    airline: string; notes: string
  }
  type PassengerEditRow = {
    _key: string; _isNew: boolean; _deleted: boolean
    id: string; name: string; type: string; age: string
    passport: string; nationality: string; contact: string; isLead: boolean
  }
  const [editFlightModal, setEditFlightModal] = useState(false)
  const [flightEditList, setFlightEditList] = useState<FlightEntry[]>([])
  const [flightChangeReason, setFlightChangeReason] = useState('')
  const [savingFlights, setSavingFlights] = useState(false)

  // Flight extraction from image/PDF
  const [flightScanLoading, setFlightScanLoading] = useState(false)
  const [flightDrivePickerOpen, setFlightDrivePickerOpen] = useState(false)

  // AI Auto-fill popups — one per detail card (passengers / flights / hotels)
  const [aiPassengerOpen, setAiPassengerOpen] = useState(false)
  const [aiFlightOpen, setAiFlightOpen] = useState(false)
  const [aiAccomOpen, setAiAccomOpen] = useState(false)

  // Data protection — section padlocks, flight origin tags, restore from history.
  // Re-fetched whenever the booking reloads (lib/data-protection.ts).
  const guard = useDataGuard(ref, booking)
  const [flightRestoreOpen, setFlightRestoreOpen] = useState(false)

  const [waModal, setWaModal] = useState(false)
  const [waPhone, setWaPhone] = useState('')
  const [waMessage, setWaMessage] = useState('')
  const [waAttachPdf, setWaAttachPdf] = useState(true)
  const [waSending, setWaSending] = useState(false)
  const [waNote, setWaNote] = useState('')
  const [waPdfType, setWaPdfType] = useState<'confirmation' | 'full'>('confirmation')
  // Attachment file format — the same document rendered as PDF or Word (.docx).
  const [waFileFormat, setWaFileFormat] = useState<'pdf' | 'word'>('pdf')
  const [waQueue, setWaQueue] = useState<Array<{ id: string; phone: string; preview: string; pdfType: string | null; fileFormat: string | null; queuedBy: string | null; queuedAt: string }>>([])

  // Email send modal
  const [emailModal, setEmailModal] = useState(false)
  const [emailTo, setEmailTo] = useState('')
  const [emailCc, setEmailCc] = useState<string[]>([])
  const [emailSending, setEmailSending] = useState(false)

  // Test mode setting (loaded when email/wa modal opens)
  const [testMode, setTestMode] = useState<boolean>(false)
  const [testSettings, setTestSettings] = useState({ testEmail1: 'sasiofficial25@gmail.com', testEmail2: 'sasindu@aahaas.com', testWhatsapp: '94778231121' })

  // QC auto-send
  const [qcAutoSending, setQcAutoSending] = useState(false)

  // Customer origin (where the customer travelled FROM) — AI/flight derived
  type CustomerOrigin = { country: string; iso2: string; city: string | null; confidence: 'high' | 'medium' | 'low'; reasoning: string; detectedAt?: string }
  const [origin, setOrigin] = useState<CustomerOrigin | null>(null)
  const [originLoading, setOriginLoading] = useState(false)

  // "Find real handler" button next to File Handler (30 Sundays placeholder).
  const [resolvingHandler, setResolvingHandler] = useState(false)

  // Whether an Accounts (external) PNL record is linked to this booking.
  // Drives the "P&L Added" step in the Operation Checklist — it goes green as
  // soon as the Accounts PNL is connected, not only when an internal P&L exists.
  const [extPnlLinked, setExtPnlLinked] = useState(false)

  // Meal preference inline editing
  const [mealPrefs, setMealPrefs] = useState<Record<string, string>>({})
  const [mealPrefsDirty, setMealPrefsDirty] = useState(false)
  const [savingMealPrefs, setSavingMealPrefs] = useState(false)
  // Meal chips save themselves (debounced per passenger, one request at a time)
  // so a preference can't be "set" on screen yet never reach the agenda.
  const mealSaveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const mealSaveChain = useRef<Promise<void>>(Promise.resolve())
  const [mealSaveState, setMealSaveState] = useState<Record<string, 'saving' | 'saved' | 'error'>>({})
  const [expandedMeal, setExpandedMeal] = useState<Set<string>>(new Set())
  const passengerNotes = usePassengerNotes(ref)

  // Version switching (V1 / V2 …)
  const [versionMenuOpen, setVersionMenuOpen] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<number | null>(null)
  const [restoringVersion, setRestoringVersion] = useState(false)

  // AI Calls & Feedback modal
  const [aiCallsModal, setAiCallsModal] = useState(false)

  // Driver Brief — the slide deck an officer reads to the allocated driver
  const [driverBriefOpen, setDriverBriefOpen] = useState(false)
  const [mailBoxOpen, setMailBoxOpen] = useState(false)
  const [checklistOpen, setChecklistOpen] = useState(false)

  // Customer feedback modal (triggered on Complete Trip)
  const [feedbackModal, setFeedbackModal] = useState(false)
  const [feedbackRating, setFeedbackRating] = useState(0)
  const [feedbackComment, setFeedbackComment] = useState('')
  const [feedbackSaving, setFeedbackSaving] = useState(false)

  // Contact info editing
  const [editContactModal, setEditContactModal] = useState(false)
  const [contactForm, setContactForm] = useState({ agentEmail: '', agentPhone: '', agentWhatsapp: '', agentAddress: '', contactEmail: '', contactPhone: '', contactWhatsapp: '', contactAddress: '' })
  const [savingContact, setSavingContact] = useState(false)
  const [contactReachKey, setContactReachKey] = useState(0)
  // QC1 / QC2 as the Trip Journey works them out (drivers + reconfirmed +
  // agenda sent; tickets purchased), handed up by the panel so the Operation
  // Checklist above it says the same thing. null until the journey loads.
  const [journeyQc, setJourneyQc] = useState<{ qc1: boolean; qc2: boolean } | null>(null)
  const onJourney = useCallback((j: TripJourney | null) => setJourneyQc(qcPassFromJourney(j)), [])
  // Guest's extra WhatsApp numbers (beyond contactWhatsapp) — same messages + AI calls.
  const extraWaStates = useGuestExtraNumbers(ref, contactReachKey)
  const [extraWa, setExtraWa] = useState<string[]>([])
  useEffect(() => { if (extraWaStates) setExtraWa(extraWaStates.map(n => `+${n.phone}`)) }, [extraWaStates])

  // Package Details & Notes inline editing
  const [pkgEditing, setPkgEditing] = useState(false)
  const [pkgForm, setPkgForm] = useState<Record<string, string>>({})
  const [savingPkg, setSavingPkg] = useState(false)

  // OneDrive folder assignment
  const [folderEditOpen, setFolderEditOpen] = useState(false)
  const [savingFolder, setSavingFolder] = useState(false)

  // TC identifier inline editing (IS Number / Reference Number / Tour Ref)
  const [tcEditOpen,    setTcEditOpen]    = useState(false)
  // B2C: AI destination detection (country + destination + hotel cities)
  const [destBusy,      setDestBusy]      = useState(false)
  const [tcEditForm,    setTcEditForm]    = useState({ isNumber: '', agentBookingId: '', cntlNumber: '', bookingRef: '' })
  const [tcEditSaving,  setTcEditSaving]  = useState(false)

  async function saveTcIdentifiers() {
    setTcEditSaving(true)
    try {
      const body: Record<string, string | null> = {}
      if (tcEditForm.isNumber.trim() !== (booking?.isNumber ?? ''))
        body.isNumber = tcEditForm.isNumber.trim() || null
      if (tcEditForm.agentBookingId.trim() !== (booking?.agentBookingId ?? ''))
        body.agentBookingId = tcEditForm.agentBookingId.trim() || null
      if (tcEditForm.cntlNumber.trim() !== (booking?.cntlNumber ?? ''))
        body.cntlNumber = tcEditForm.cntlNumber.trim() || null
      // bookingRef edit only for super admins — include only if changed
      const isSA = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)
      if (isSA && tcEditForm.bookingRef.trim() && tcEditForm.bookingRef.trim() !== ref)
        body.bookingRef = tcEditForm.bookingRef.trim()
      if (Object.keys(body).length === 0) { setTcEditOpen(false); return }
      const res = await fetch(`/api/bookings/${ref}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Identifiers updated')
      await load()
      setTcEditOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setTcEditSaving(false)
    }
  }

  function openPkgEdit() {
    const form: Record<string, string> = {}
    for (const f of PACKAGE_NOTE_FIELDS) form[f.key] = (booking?.[f.key] as string | null) ?? ''
    setPkgForm(form)
    setPkgEditing(true)
  }

  /**
   * Save the package/notes text.
   *
   * Only fields that actually changed are sent: the API marks whatever it
   * receives as hand-edited, and re-sending an untouched field would claim an
   * edit nobody made — which would then make the next AppleSystem fetch stop
   * and ask about a field it could have updated cleanly.
   */
  async function savePackageNotes() {
    setSavingPkg(true)
    try {
      const body: Record<string, string | null> = {}
      for (const f of PACKAGE_NOTE_FIELDS) {
        const next = (pkgForm[f.key] ?? '').trim()
        const prev = ((booking?.[f.key] as string | null) ?? '').trim()
        if (next !== prev) body[f.key] = next || null
      }
      if (Object.keys(body).length === 0) { setPkgEditing(false); return }
      const res = await fetch(`/api/bookings/${ref}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success(`Saved — ${Object.keys(body).length} field(s) updated`)
      await load()
      setPkgEditing(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSavingPkg(false)
    }
  }

  async function saveFolder(url: string | null) {
    setSavingFolder(true)
    try {
      const res = await fetch(`/api/bookings/${ref}/folder`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderUrl: url || null }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      setBooking((prev: any) => ({ ...prev, onedriveFolderUrl: url || null }))
      setFolderEditOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save folder')
    } finally {
      setSavingFolder(false)
    }
  }

  async function loadTestMode() {
    try {
      const res = await fetch('/api/admin/settings')
      const json = await res.json()
      if (json.success) {
        const d = json.data as Record<string, string>
        const mode = d['use_test_data'] === 'true'
        const settings = {
          testEmail1:   d['test_email_1']  ?? 'sasiofficial25@gmail.com',
          testEmail2:   d['test_email_2']  ?? 'sasindu@aahaas.com',
          testWhatsapp: d['test_whatsapp'] ?? '94778231121',
        }
        setTestMode(mode)
        setTestSettings(settings)
        return { mode, settings }
      }
    } catch { /* ignore */ }
    return { mode: false, settings: testSettings }
  }

  async function load() {
    try {
      const res = await fetch(`/api/bookings/${ref}`)
      const json = await res.json()
      if (json.success) setBooking(json.data)
      else toast.error('Booking not found')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load(); loadWaQueue() }, [ref])

  // OPS_AI applies changes through its own endpoint, outside this page's data
  // flow, so it announces a write and we re-pull the booking to show it.
  useEffect(() => {
    const onMutated = () => load()
    window.addEventListener('ops-ai:mutated', onMutated)
    return () => window.removeEventListener('ops-ai:mutated', onMutated)
  }, [ref])

  async function restoreVersion(versionNo: number) {
    setRestoringVersion(true)
    try {
      const res = await fetch(`/api/bookings/${ref}/versions/${versionNo}/restore`, { method: 'POST' })
      const json = await res.json()
      if (json.success) {
        const kept: string[] = json.data?.lockedSections ?? []
        toast.success(`Switched to version V${versionNo}`, kept.length
          ? { description: `Locked — left as they were: ${kept.map(s => LOCK_SECTION_LABELS[s as LockSection] ?? s).join(', ')}` }
          : undefined)
        setRestoreTarget(null)
        setVersionMenuOpen(false)
        await load()
      } else {
        toast.error(json.error || 'Failed to switch version')
      }
    } catch {
      toast.error('Failed to switch version')
    } finally {
      setRestoringVersion(false)
    }
  }

  // Load any previously-detected customer origin from cache — and auto-detect
  // once if nothing has been detected yet, so the card fills in on open.
  useEffect(() => {
    let active = true
    fetch(`/api/bookings/${ref}/customer-origin`)
      .then(r => r.json())
      .then(j => {
        if (!active) return
        if (j.success && j.data?.country) setOrigin(j.data)
        else detectOrigin(true) // no cache yet → detect silently in the background
      })
      .catch(() => { /* non-critical */ })
    return () => { active = false }
  }, [ref])

  // Is an Accounts (external) PNL record linked? Used by the Operation Checklist.
  useEffect(() => {
    let active = true
    fetch(`/api/bookings/${ref}/ext-pnl`)
      .then(r => r.json())
      .then(j => { if (active) setExtPnlLinked(!!(j.success && j.data)) })
      .catch(() => { /* non-critical */ })
    return () => { active = false }
  }, [ref])

  // detectOrigin(auto): `auto` runs silently on page open (no toasts); the
  // Re-detect button calls it with auto=false to surface success/errors.
  async function detectOrigin(auto = false) {
    setOriginLoading(true)
    try {
      const res = await fetch(`/api/bookings/${ref}/customer-origin${auto ? '?auto=1' : ''}`, { method: 'POST' })
      const text = await res.text()
      let json: { success?: boolean; error?: string; data?: CustomerOrigin } = {}
      try { json = text ? JSON.parse(text) : {} } catch { /* non-JSON body — handled below */ }
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || `Origin detection failed (HTTP ${res.status})`)
      }
      setOrigin(json.data)
      if (!auto) toast.success(`Origin detected: ${json.data.country}`)
    } catch (err) {
      if (!auto) toast.error(err instanceof Error ? err.message : 'Origin detection failed')
    } finally {
      setOriginLoading(false)
    }
  }

  // Bookings from the 30 Sundays feed land with the placeholder file handler
  // "30sundays Aahaas"; the quotation tool records the real name against the
  // same IS number. This runs automatically 10 min after creation — the button
  // is for when someone does not want to wait.
  async function resolveFileHandler() {
    setResolvingHandler(true)
    try {
      const res  = await fetch(`/api/bookings/${ref}/resolve-file-handler`, { method: 'POST' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Resolve failed')
      if (json.data.status === 'replaced') {
        toast.success(`File handler updated — ${json.data.to}`)
        await load()
      } else if (json.data.status === 'no-match') {
        toast.info('No real file handler recorded for this IS number yet')
      } else {
        toast.info('File handler is already a real name')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Resolve failed')
    } finally {
      setResolvingHandler(false)
    }
  }

  useEffect(() => {
    if (booking) {
      setContactForm({
        agentEmail:     String(booking.agentEmail     ?? ''),
        agentPhone:     String(booking.agentPhone     ?? ''),
        agentWhatsapp:  String(booking.agentWhatsapp  ?? ''),
        agentAddress:   String(booking.agentAddress   ?? ''),
        contactEmail:   String(booking.contactEmail   ?? ''),
        contactPhone:   String(booking.contactPhone   ?? ''),
        contactWhatsapp: String(booking.contactWhatsapp ?? ''),
        contactAddress: String(booking.contactAddress ?? ''),
      })
      // Initialise meal preference map from loaded passengers
      const prefs: Record<string, string> = {}
      for (const p of (booking.passengers ?? [])) {
        prefs[p.id as string] = (p.mealPreference as string) ?? ''
      }
      setMealPrefs(prefs)
      setMealPrefsDirty(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking])

  async function doTransition(endpoint: string, body: Record<string, unknown> = {}) {
    setActionLoading(endpoint)
    try {
      const res = await fetch(`/api/bookings/${ref}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success(json.message ?? 'Action completed')
      await load()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Action failed')
    } finally {
      setActionLoading(null)
    }
  }

  if (loading) return (
    <div className="flex items-center justify-center h-screen">
      <LogoSpinner size={64} label="Loading booking…" />
    </div>
  )

  if (!booking) return (
    <div className="flex flex-col items-center justify-center h-screen">
      <p className="text-slate-500">Booking not found</p>
      <button onClick={() => router.push('/dashboard/bookings')} className="mt-4 text-brand-600 hover:underline text-sm">Go to All Bookings</button>
    </div>
  )

  const status = booking.status as BookingStatus
  const isCancelled = status === 'CANCELLED'
  const isPendingCancel = status === 'PENDING_CANCELLATION'
  const transitions = getAvailableTransitions(status, role)
  const daysUntil = getDaysUntilTrip(booking.arrivalDate as string)
  // Guest filled the digital feedback form → the trip counts as fully reviewed
  const hasGuestFeedback = Boolean(booking.guestFeedback)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const passengers: any[] = booking.passengers ?? []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const flights: any[] = booking.flights ?? []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const accommodations: any[] = booking.accommodations ?? []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const itinerary: any[] = booking.itineraryItems ?? []
  // AppleSystem fields with no column (agent id, sales person, day routes).
  const asExtras = (booking as any).asExtras as
    | { agentId: string | null; salesPerson: string | null; dayRoutes: { dayNo: number; date: string; route: string; overview?: string }[] }
    | null
    | undefined
  const routeByDay = new Map<number, string>((asExtras?.dayRoutes ?? []).map(d => [d.dayNo, d.route]))
  const overviewByDay = new Map<number, string>(
    (asExtras?.dayRoutes ?? []).filter(d => d.overview?.trim()).map(d => [d.dayNo, d.overview!.trim()]),
  )
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const changeRequests: any[] = booking.changeRequests ?? []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const statusEvents: any[] = booking.statusEvents ?? []
  const pnl = booking.pnl ?? null
  // Who clicked "Confirm Booking" / "Mark Operations Ready" — read off the status
  // trail (ordered newest first, so .find() returns the latest transition).
  const confirmedByEvent  = statusEvents.find(ev => ev.toState === 'BT_CONFIRMED')
  const opsReadyByEvent   = statusEvents.find(ev => ev.toState === 'OPERATIONS_READY')
  const bookingConfirmedBy = (confirmedByEvent?.actor?.name as string | undefined) || (booking.checkedBy as string | undefined) || null
  const operationReadyBy   = (opsReadyByEvent?.actor?.name as string | undefined) || (booking.reconfirmBy as string | undefined) || null
  // Apple System imports carry no TC "Destination" line, so fall back to the
  // booking's operation country (VN… → Vietnam) rather than showing a blank.
  const opCountry = booking.operationCountry as OperationCountry | null | undefined
  const tourDestination =
    (booking.tourDestination as string | undefined)?.trim() ||
    (opCountry && opCountry !== 'ALL' ? countryLabel(opCountry) : null)
  // Allocated drivers — unique names across all agenda assignments
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allocatedDrivers: string[] = Array.from(new Set(
    (((booking.tourAgenda as any)?.items ?? []) as any[])
      .map(item => item?.assignment?.driverName as string | undefined)
      .filter((n): n is string => !!n && n.trim().length > 0)
      .map(n => n.trim()),
  ))
  // Guest contact number — customer phone first, then WhatsApp, then any passenger contact
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const guestContactNumber: string | null =
    (booking.contactPhone as string | undefined) ||
    (booking.contactWhatsapp as string | undefined) ||
    (passengers.find((p: any) => p.contact)?.contact as string | undefined) ||
    null
  const hasPnlData = !!(pnl && ((pnl as any).lineItems?.length ?? 0) > 0) || extPnlLinked
  // Manual customer feedback recorded by the TE team on Complete Trip / Get Feedback
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const customerFeedback: any = booking.customerFeedback ?? null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const emergencyContacts: any[] = booking.emergencyContacts ?? []
  // Client numbers come first (WhatsApp target = customer only)
  // Agent numbers listed last, labeled as not recommended for WhatsApp
  const availablePhones: { label: string; value: string }[] = [
    booking.contactWhatsapp ? { label: `✓ Customer WhatsApp: ${booking.contactWhatsapp}`, value: String(booking.contactWhatsapp) } : null,
    booking.contactPhone    ? { label: `✓ Customer Phone: ${booking.contactPhone}`,    value: String(booking.contactPhone) }    : null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...passengers.filter((p: any) => p.contact).map((p: any) => ({ label: `✓ ${p.name as string}: ${p.contact as string}`, value: p.contact as string })),
    booking.agentWhatsapp   ? { label: `— Agent WhatsApp (not for WA): ${booking.agentWhatsapp}`,  value: String(booking.agentWhatsapp) }  : null,
    booking.agentPhone      ? { label: `— Agent Phone (not for WA): ${booking.agentPhone}`,         value: String(booking.agentPhone) }      : null,
  ].filter((x): x is { label: string; value: string } => x !== null)

  const availableEmails: { label: string; value: string }[] = [
    booking.agentEmail ? { label: `Agent: ${booking.agentEmail}`, value: String(booking.agentEmail) } : null,
    booking.contactEmail ? { label: `Customer: ${booking.contactEmail}`, value: String(booking.contactEmail) } : null,
  ].filter((x): x is { label: string; value: string } => x !== null)

  const canViewClientDetails = ['BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)
  const canEditBooking = ['GT_USER', 'GT_TE_USER', 'BT_USER', 'TE_USER', 'AC_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)

  // Provenance for the package/notes text: which fields were typed here, and
  // which ones an AppleSystem fetch is waiting on a replace/skip answer for.
  // Both come from the booking GET (`booking-field-edits.ts`), so the badges
  // never need a second round trip.
  const noteFieldEdits = (booking.noteFieldEdits ?? {}) as Record<string, { at: string; by: string }>
  const pendingNoteConflicts = (
    (booking.notePendingConflicts?.items ?? []) as { field: string }[]
  ).map(i => i.field)

  // Vietnam Ground (Limited) sees a cut-down booking page: Overview & Status,
  // Tour Confirmation, QC, Passengers/Flights/Hotels, Contacts, Itinerary and
  // Package & Notes — plus the Agenda / Tickets / Drivers / PDF buttons only.
  const isVnGroundLimited = role === 'GT_VN_USER'

  // The Vietnam ground desk is not a booking editor — it cannot touch dates,
  // pax, package text or the TC. It does own two live-operations jobs that the
  // Vietnam team was granted: keeping the traveller's contact number correct,
  // and keeping meal preferences correct. Those two get their own gates rather
  // than widening `canEditBooking`, which unlocks the whole file.
  // The matching server-side rule lives in `api/bookings/[ref]/route.ts` (PUT).
  const canEditContacts   = canEditBooking || isVnGroundLimited
  const canEditPassengers = canEditBooking || isVnGroundLimited

  // Likely country of each party — powers the "add +91" one-tap fix on a
  // number typed without its country code. Guest: stated nationality, then the
  // lead passenger's; MakeMyTrip guests are overwhelmingly Indian.
  const isMmtAgent = /make\s*my\s*trip|\bmmt\b/i.test(String(booking.agent ?? ''))
  const leadPax = ((booking.passengers ?? []) as { isLead?: boolean; nationality?: string | null }[]).find(p => p.isLead)
  const guestPhoneHint = guessCountry(booking.contactCountry as string | null, leadPax?.nationality, isMmtAgent ? 'IN' : null)
  const agentPhoneHint = guessCountry(isMmtAgent ? 'IN' : null, booking.contactCountry as string | null)

  const canEditFlights = ['TE_USER', 'GT_TE_USER', 'BT_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)

  // ── Hotel Only ──────────────────────────────────────────────────────────────
  // Accommodation and nothing else. The flag waives seven modules; each section
  // below asks `hoWaives(...)` rather than testing the flag itself, so what the
  // page hides is exactly what `hotel-only.ts` says is waived — and the reports
  // that read the same list can never show a different story.
  const hotelOnly = isHotelOnlyBooking(booking as { hotelOnly?: boolean | null })
  // Flight Only waives the same way (plus hotels, minus flights) — `opsWaives`
  // answers for whichever mark is set, so every section below covers both.
  const flightOnly = isFlightOnlyBooking(booking as { flightOnly?: boolean | null })
  // Activity Only waives hotels and flights only, so it joins `hoWaives` for
  // those two cards and changes nothing else.
  const activityOnly = isActivityOnlyBooking(booking as { activityOnly?: boolean | null })
  const hoWaives = (m: OpsModule) =>
    opsWaives(booking as { hotelOnly?: boolean | null; flightOnly?: boolean | null }, m)
    || activityOnlyWaives(booking as { activityOnly?: boolean | null }, m)
  const opsOnlyLabel = flightOnly ? 'Flight Only' : 'Hotel Only'
  const canSetHotelOnly = ['BT_USER', 'GT_USER', 'GT_TE_USER', 'TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)
    && status !== 'CANCELLED'

  function openEditFlight() {
    setFlightEditList(
      (booking.flights ?? []).map((f: Record<string, unknown>, i: number) => ({
        _key: String(f.id ?? i),
        _isNew: false,
        _deleted: false,
        id: String(f.id ?? ''),
        flightNo: String(f.flightNo ?? ''),
        date: f.date ? String(f.date).slice(0, 10) : '',
        fromApt: String(f.fromApt ?? ''),
        depTime: String(f.depTime ?? ''),
        toApt: String(f.toApt ?? ''),
        arrTime: String(f.arrTime ?? ''),
        airline: String(f.airline ?? ''),
        notes: String(f.notes ?? ''),
      }))
    )
    setFlightChangeReason('')
    setEditFlightModal(true)
  }

  function updateFlight(key: string, field: string, value: string) {
    setFlightEditList(prev => prev.map(f => f._key === key ? { ...f, [field]: value } : f))
  }

  function addNewFlight() {
    const key = `new-${Date.now()}`
    setFlightEditList(prev => [...prev, {
      _key: key, _isNew: true, _deleted: false,
      id: '', flightNo: '', date: '', fromApt: '', depTime: '',
      toApt: '', arrTime: '', airline: '', notes: '',
    }])
  }

  function removeFlight(key: string) {
    setFlightEditList(prev => prev.map(f => f._key === key ? { ...f, _deleted: true } : f))
  }

  async function saveFlightEdits() {
    setSavingFlights(true)
    try {
      const active = flightEditList.filter(f => !f._deleted)
      const deleted = flightEditList.filter(f => f._deleted && !f._isNew)

      const flightUpdates = active.filter(f => !f._isNew).map(({ id, flightNo, date, fromApt, depTime, toApt, arrTime, airline, notes }) => ({
        id, flightNo, date, fromApt, depTime, toApt, arrTime, airline, notes,
      }))
      const flightAdds = active.filter(f => f._isNew).map(({ flightNo, date, fromApt, depTime, toApt, arrTime, airline, notes }) => ({
        flightNo, date, fromApt, depTime, toApt, arrTime, airline, notes,
      }))
      const flightDeletes = deleted.map(f => f.id)

      const res = await fetch(`/api/bookings/${ref}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          flightUpdates,
          flightAdds,
          flightDeletes,
          amendmentNote: flightChangeReason.trim() || undefined,
        }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Flight details updated')
      setEditFlightModal(false)
      setFlightChangeReason('')
      await load()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally { setSavingFlights(false) }
  }

  /**
   * Merges AI-extracted flight segments into the flight edit form as new rows
   * and opens it, so nothing is written until the handler reviews and saves.
   */
  function applyExtractedFlights(extracted: ExtractedFlight[]) {
    if (extracted.length === 0) { toast.info('No flight segments found'); return }
    const newEntries: FlightEntry[] = extracted.map(f => ({
      _key: `scan-${Date.now()}-${Math.random()}`,
      _isNew: true,
      _deleted: false,
      id: '',
      flightNo: f.flightNo ?? '',
      date: (f.date ?? '').slice(0, 10),
      fromApt: f.fromApt ?? '',
      depTime: f.depTime ?? '',
      toApt: f.toApt ?? '',
      arrTime: f.arrTime ?? '',
      airline: f.airline ?? '',
      notes: f.notes ?? '',
    }))
    const existing: FlightEntry[] = (booking.flights ?? []).map((f: Record<string, unknown>, i: number) => ({
      _key: String(f.id ?? i),
      _isNew: false,
      _deleted: false,
      id: String(f.id ?? ''),
      flightNo: String(f.flightNo ?? ''),
      date: f.date ? String(f.date).slice(0, 10) : '',
      fromApt: String(f.fromApt ?? ''),
      depTime: String(f.depTime ?? ''),
      toApt: String(f.toApt ?? ''),
      arrTime: String(f.arrTime ?? ''),
      airline: String(f.airline ?? ''),
      notes: String(f.notes ?? ''),
    }))
    setFlightEditList([...existing, ...newEntries])
    setFlightChangeReason('')
    setEditFlightModal(true)
    toast.success(`${extracted.length} flight segment${extracted.length > 1 ? 's' : ''} extracted — review and save`)
  }

  /** Same idea for passengers: extracted travellers become new rows to review. */
  function applyExtractedPassengers(extracted: ExtractedPassenger[]) {
    if (extracted.length === 0) { toast.info('No passengers found'); return }
    const existing: PassengerEditRow[] = (booking.passengers ?? []).map((p: Record<string, unknown>, i: number) => ({
      _key: String(p.id ?? i),
      _isNew: false,
      _deleted: false,
      id: String(p.id ?? ''),
      name: String(p.name ?? ''),
      type: String(p.type ?? 'ADULT'),
      age: p.age != null ? String(p.age) : '',
      passport: String(p.passport ?? ''),
      nationality: String(p.nationality ?? ''),
      contact: String(p.contact ?? ''),
      isLead: !!p.isLead,
    }))
    // Skip anyone already on the booking (same name) so re-scanning is safe.
    const knownNames = new Set(existing.map(p => p.name.trim().toLowerCase()).filter(Boolean))
    const additions: PassengerEditRow[] = extracted
      .filter(p => (p.name ?? '').trim() && !knownNames.has(String(p.name).trim().toLowerCase()))
      .map(p => ({
        _key: `ai-${Date.now()}-${Math.random()}`,
        _isNew: true,
        _deleted: false,
        id: '',
        name: String(p.name ?? '').trim(),
        type: ['ADULT', 'CHILD', 'INFANT'].includes(String(p.type ?? '').toUpperCase()) ? String(p.type).toUpperCase() : 'ADULT',
        age: p.age != null && p.age !== '' ? String(p.age) : '',
        passport: String(p.passport ?? ''),
        nationality: String(p.nationality ?? ''),
        contact: String(p.contact ?? ''),
        isLead: false,
      }))

    if (additions.length === 0) {
      toast.info('Every extracted passenger is already on this booking')
      return
    }
    const rows = [...existing, ...additions]
    if (!rows.some(r => r.isLead)) rows[0] = { ...rows[0], isLead: true }
    setPassengerEditList(rows)
    setEditPassengerModal(true)
    toast.success(`${additions.length} passenger${additions.length > 1 ? 's' : ''} extracted — review and save`)
  }

  /** And for hotels: extracted stays become new-hotel rows in the accom form. */
  function applyExtractedAccommodations(extracted: ExtractedAccommodation[]) {
    if (extracted.length === 0) { toast.info('No hotels found'); return }
    const edits: Record<string, unknown> = {}
    accommodations.forEach((a) => {
      edits[a.id as string] = { hotel: a.hotel, roomType: a.roomType ?? '', address: a.address ?? '', contact: a.contact ?? '', mealType: a.mealType ?? '', ownArrangement: isOwnArrangement(a) }
    })
    setAccomEdits(edits)
    setDeletedAccomIds([])
    setNewAccoms(extracted.map(a => ({
      city: String(a.city ?? ''),
      hotel: String(a.hotel ?? ''),
      checkIn: String(a.checkIn ?? '').slice(0, 10),
      checkOut: String(a.checkOut ?? '').slice(0, 10),
      roomType: String(a.roomType ?? ''),
      mealType: String(a.mealType ?? ''),
      contact: String(a.contact ?? ''),
      address: String(a.address ?? ''),
      // The extractor flags "(Own arrangement)" stays itself; the text
      // heuristic still backs it up. The operator can flip it in the form.
      ownArrangement: a.ownArrangement === true || isOwnArrangement(a as unknown as Record<string, unknown>),
    })))
    setEditAccomModal(true)
    toast.success(`${extracted.length} hotel${extracted.length > 1 ? 's' : ''} extracted — review and save`)
  }

  async function handleFlightDriveFileSelected(file: CloudFile) {
    setFlightDrivePickerOpen(false)
    setFlightScanLoading(true)
    try {
      const res = await fetch(`/api/bookings/${ref}/flights/extract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: file.id, itemName: file.name }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error ?? 'Extraction failed')
      applyExtractedFlights(json.data.flights ?? [])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Flight extraction failed')
    } finally {
      setFlightScanLoading(false)
    }
  }

  function openEditBooking() {
    setBookingForm({
      agent: String(booking.agent ?? ''),
      fileHandler: String(booking.fileHandler ?? ''),
      agentBookingId: String(booking.agentBookingId ?? ''),
      arrivalDate: booking.arrivalDate ? String(booking.arrivalDate).slice(0, 10) : '',
      departureDate: booking.departureDate ? String(booking.departureDate).slice(0, 10) : '',
      paxAdults: String(booking.paxAdults ?? 2),
      paxChildren: String(booking.paxChildren ?? 0),
      paxInfants: String(booking.paxInfants ?? 0),
      quotedTotal: String(booking.quotedTotal ?? ''),
      currency: String(booking.currency ?? 'USD'),
      terms: String(booking.terms ?? ''),
      exclusions: String(booking.exclusions ?? ''),
      policyNotes: String(booking.policyNotes ?? ''),
      amendmentNote: String(booking.amendmentNote ?? ''),
      valueAddedServices: String(booking.valueAddedServices ?? ''),
      packageIncludes:    String(booking.packageIncludes    ?? ''),
      packageExcludes:    String(booking.packageExcludes    ?? ''),
      importantNotes:     String(booking.importantNotes     ?? ''),
      tips:               String(booking.tips               ?? ''),
      otherNote:          String(booking.otherNote          ?? ''),
      clientRequest:      String(booking.clientRequest      ?? ''),
    })
    setEditBookingModal(true)
  }

  async function saveBookingEdits() {
    setSavingBooking(true)
    try {
      const res = await fetch(`/api/bookings/${ref}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...bookingForm,
          paxAdults: Number(bookingForm.paxAdults),
          paxChildren: Number(bookingForm.paxChildren),
          paxInfants: Number(bookingForm.paxInfants),
          quotedTotal: Number(bookingForm.quotedTotal),
        }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Booking updated')
      setEditBookingModal(false)
      await load()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally { setSavingBooking(false) }
  }

  async function saveAccomEdits() {
    setSavingAccom(true)
    try {
      const accommodationUpdates = Object.entries(accomEdits)
        .filter(([id]) => !deletedAccomIds.includes(id))
        .map(([id, fields]) => ({ id, ...fields }))
      const filledNew = newAccoms.filter(a => a.hotel.trim() && a.city.trim() && a.checkIn && a.checkOut)
      // Own vs company arranged decides whether the stay needs a D-10 pre-check,
      // so a new hotel is never saved on an unstated default.
      if (filledNew.some(a => a.ownArrangement === null)) {
        toast.error('Select who arranged each new hotel — company or own arrangement')
        return
      }
      const accommodationAdds = filledNew.map(a => {
        const nights = Math.max(1, Math.round((new Date(a.checkOut).getTime() - new Date(a.checkIn).getTime()) / 86400000))
        return { ...a, nights, ownArrangement: a.ownArrangement === true }
      })
      const res = await fetch(`/api/bookings/${ref}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accommodationUpdates,
          accommodationDeletes: deletedAccomIds,
          ...(accommodationAdds.length > 0 && { accommodationAdds }),
        }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      const synced = Number(json.data?.agendaMealsSynced ?? 0)
      const hotelRows = Number(json.data?.agendaHotels?.changed ?? 0)
      const carried = [
        hotelRows > 0 && `hotel updated on ${hotelRows} agenda line${hotelRows !== 1 ? 's' : ''}`,
        synced > 0 && `meal plan updated on ${synced} agenda line${synced !== 1 ? 's' : ''}`,
      ].filter(Boolean)
      toast.success(['Accommodation updated', carried.join(', ')].filter(Boolean).join(' — '))
      if (json.data?.agendaHotels?.held) {
        toast.error('The agenda is confirmed, so it still shows the old hotel. Release the confirmation and change it there.', { duration: 9000 })
      }
      setEditAccomModal(false)
      setAccomEdits({})
      setDeletedAccomIds([])
      setNewAccoms([])
      await load()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally { setSavingAccom(false) }
  }

  function openEditPassengers() {
    const rows: PassengerEditRow[] = (booking.passengers ?? []).map((p: Record<string, unknown>, i: number) => ({
      _key: String(p.id ?? i),
      _isNew: false,
      _deleted: false,
      id: String(p.id ?? ''),
      name: String(p.name ?? ''),
      type: String(p.type ?? 'ADULT'),
      age: p.age != null ? String(p.age) : '',
      passport: String(p.passport ?? ''),
      nationality: String(p.nationality ?? ''),
      contact: String(p.contact ?? ''),
      isLead: !!p.isLead,
    }))

    if (rows.length > 0 && !rows.some(r => r.isLead)) {
      rows[0] = { ...rows[0], isLead: true }
    }

    setPassengerEditList(rows)
    setEditPassengerModal(true)
  }

  function updatePassengerRow(key: string, field: keyof Omit<PassengerEditRow, '_key' | '_isNew' | '_deleted' | 'id'>, value: string | boolean) {
    setPassengerEditList(prev => {
      const next = prev.map(p => (p._key === key ? ({ ...p, [field]: value } as PassengerEditRow) : p))
      if (field === 'isLead' && value === true) {
        return next.map(p => (p._key === key ? { ...p, isLead: true } : { ...p, isLead: false }))
      }
      return next
    })
  }

  function addPassengerRow() {
    setPassengerEditList(prev => [...prev, {
      _key: `new-${Date.now()}`,
      _isNew: true,
      _deleted: false,
      id: '',
      name: '',
      type: 'ADULT',
      age: '',
      passport: '',
      nationality: '',
      contact: '',
      isLead: prev.filter(p => !p._deleted).length === 0,
    }])
  }

  function deletePassengerRow(key: string) {
    setPassengerEditList(prev => prev.map(p => p._key === key ? { ...p, _deleted: true } : p))
  }

  async function savePassengerEdits() {
    setSavingPassengers(true)
    try {
      const active = passengerEditList.filter(p => !p._deleted)
      if (active.length === 0) {
        toast.error('At least one passenger is required')
        return
      }

      const rows = active.map(p => ({ ...p }))
      const leadIndex = rows.findIndex(p => p.isLead)
      if (leadIndex === -1) {
        rows[0].isLead = true
      } else {
        rows.forEach((p, idx) => { p.isLead = idx === leadIndex })
      }

      if (rows.some(p => !p.name.trim())) {
        toast.error('Passenger name is required')
        return
      }

      const parseAge = (value: string) => {
        if (!value.trim()) return null
        const n = Number(value)
        if (Number.isNaN(n)) throw new Error('Passenger age must be a number')
        return n
      }

      const passengerUpdates = rows
        .filter(p => !p._isNew)
        .map(p => ({
          id: p.id,
          name: p.name.trim(),
          type: p.type || 'ADULT',
          age: parseAge(p.age),
          passport: p.passport.trim() || null,
          nationality: p.nationality.trim() || null,
          contact: p.contact.trim() || null,
          isLead: p.isLead,
        }))

      const passengerAdds = rows
        .filter(p => p._isNew)
        .map(p => ({
          name: p.name.trim(),
          type: p.type || 'ADULT',
          age: parseAge(p.age),
          passport: p.passport.trim() || null,
          nationality: p.nationality.trim() || null,
          contact: p.contact.trim() || null,
          isLead: p.isLead,
        }))

      if (passengerUpdates.length === 0 && passengerAdds.length === 0 && !passengerEditList.some(p => p._deleted && !p._isNew)) {
        toast.error('No passenger changes to save')
        return
      }

      const passengerDeletes = passengerEditList.filter(p => p._deleted && !p._isNew).map(p => p.id)

      const res = await fetch(`/api/bookings/${ref}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passengerUpdates,
          passengerAdds,
          passengerDeletes,
        }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Passengers updated')
      setEditPassengerModal(false)
      setPassengerEditList([])
      await load()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSavingPassengers(false)
    }
  }

  function getOperationTeamName(): string {
    const c = booking.operationCountry
    if (c === 'VIETNAM')            return 'Vietnam Ground Operation Team'
    if (c === 'SRILANKA')           return 'Sri Lanka Ground Operation Team'
    if (c === 'SINGAPORE')          return 'Singapore Ground Operation Team'
    if (c === 'MALAYSIA')           return 'Malaysia Ground Operation Team'
    if (c === 'SINGAPORE_MALAYSIA') return 'Singapore & Malaysia Ground Operation Team'
    return 'Ground Operation Team'
  }

  function buildConfirmationMessage(firstName: string): string {
    const team = getOperationTeamName()
    return `Hello ${firstName},
Greetings from ${team}! 🌟

Please find the attached *Tour Confirmation* for your upcoming trip.

*Booking Reference:* ${ref}
*Travel Dates:* ${booking.arrivalDate ? new Date(booking.arrivalDate as string).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'} – ${booking.departureDate ? new Date(booking.departureDate as string).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
*Passengers:* ${booking.paxAdults ?? 0} Adults${(booking.paxChildren as number) > 0 ? `, ${booking.paxChildren} Children` : ''}${(booking.paxInfants as number) > 0 ? `, ${booking.paxInfants} Infants` : ''}

Kindly review the attached PDF and confirm:
✅ All passenger names & contact number are correct
✅ Flight details (if any) are accurate

We kindly request the following information:
1️⃣ Meal preference — Vegetarian or Non-Vegetarian?
2️⃣ Any special assistance required for seniors or infants?

${buildEmergencyContactsBlock(booking.operationCountry as string | null)}

Please reply with your confirmation at the earliest.
Thank you! 🙏
*${team}*`
  }

  function buildFullDetailsMessage(firstName: string): string {
    const team = getOperationTeamName()
    return `Hello ${firstName},
Greetings from ${team}! 🌟

Please find the *Full Tour Details & Vouchers* for your upcoming trip to Vietnam.

*Booking Reference:* ${ref}
*Travel Dates:* ${booking.arrivalDate ? new Date(booking.arrivalDate as string).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'} – ${booking.departureDate ? new Date(booking.departureDate as string).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}

This document includes:
✅ Complete day-by-day itinerary & tour agenda
✅ Driver & vehicle assignments
✅ All tickets and voucher receipts

Please keep this document handy throughout your travel.

${buildEmergencyContactsBlock(booking.operationCountry as string | null)}

Wishing you a wonderful trip! ✈️
*${team}*`
  }

  function getAutoSendInfo(daysUntilTrip: number, daysBefore: number): { label: string; urgent: boolean } {
    const d = daysUntilTrip - daysBefore
    if (daysUntilTrip <= 0) return { label: 'trip started', urgent: true }
    if (d > 1) return { label: `in ${d}d`, urgent: d <= 2 }
    if (d === 1) return { label: 'tomorrow', urgent: true }
    if (d === 0) return { label: 'today', urgent: true }
    return { label: `${Math.abs(d)}d overdue`, urgent: true }
  }

  function openEditContact() {
    setContactForm({
      agentEmail:     String(booking.agentEmail     ?? ''),
      agentPhone:     String(booking.agentPhone     ?? ''),
      agentWhatsapp:  String(booking.agentWhatsapp  ?? ''),
      agentAddress:   String(booking.agentAddress   ?? ''),
      contactEmail:   String(booking.contactEmail   ?? ''),
      contactPhone:   String(booking.contactPhone   ?? ''),
      contactWhatsapp: String(booking.contactWhatsapp ?? ''),
      contactAddress: String(booking.contactAddress ?? ''),
    })
    setEditContactModal(true)
  }

  async function saveContactEdits() {
    // Every number must carry its country code — it is what WhatsApp briefings,
    // the feedback request and AI calls dial. An old value nobody touched is
    // let through (the server applies the same rule).
    const PHONE_FIELDS = [
      ['agentPhone', 'Agent phone', agentPhoneHint], ['agentWhatsapp', 'Agent WhatsApp', agentPhoneHint],
      ['contactPhone', 'Guest phone', guestPhoneHint], ['contactWhatsapp', 'Guest WhatsApp', guestPhoneHint],
    ] as const
    const form = {
      ...contactForm,
      // WhatsApp falls back to the phone when left empty
      agentWhatsapp:   (contactForm.agentWhatsapp   || contactForm.agentPhone).trim(),
      contactWhatsapp: (contactForm.contactWhatsapp || contactForm.contactPhone).trim(),
    }
    for (const [field, label, hint] of PHONE_FIELDS) {
      const value = form[field]
      const v = checkPhone(value, hint)
      if (v.state === 'empty') continue
      if (v.state === 'valid') {
        // WhatsApp is stored digits-only, phone as "+91 9535250259"
        form[field] = field.endsWith('Whatsapp') ? v.digits : v.pretty
        continue
      }
      if (value === String(booking[field] ?? '').trim()) continue
      toast.error(`${label}: ${phoneProblem(v)}`)
      return
    }
    // Extra guest WhatsApp numbers: each needs its country code too.
    const extraDigits: string[] = []
    for (let i = 0; i < extraWa.length; i++) {
      const v = checkPhone(extraWa[i], guestPhoneHint)
      if (v.state === 'empty') continue
      if (v.state !== 'valid') { toast.error(`Extra WhatsApp ${i + 2}: ${phoneProblem(v)}`); return }
      extraDigits.push(v.digits)
    }
    const extraSaved = (extraWaStates ?? []).map(n => n.phone)
    const extraChanged = extraDigits.join(',') !== extraSaved.join(',')

    setSavingContact(true)
    try {
      const res = await fetch(`/api/bookings/${ref}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      if (extraChanged) {
        const xr = await fetch(`/api/bookings/${ref}/guest-numbers`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ extraWhatsapp: extraDigits }),
        }).then(r => r.json()).catch(() => null)
        if (!xr?.success) {
          toast.error(`Contact saved, but the extra WhatsApp numbers were not: ${xr?.error ?? 'request failed'}`)
        } else {
          const d = xr.data as { added: string[]; removed: string[]; approvals: { stage: string }[]; calls: { calling: boolean; reason: string | null } }
          const asked = d.approvals.filter(a => a.stage === 'requested' || a.stage === 'rate-limited').length
          toast.success(`Extra WhatsApp numbers saved${d.added.length ? ` · ${d.added.length} added` : ''}${d.removed.length ? ` · ${d.removed.length} removed` : ''}`, {
            description: [
              'They get every automatic WhatsApp the main number gets',
              asked ? `“Allow calls” request sent to ${asked}` : null,
              d.calls.calling ? 'AI calls set up on each' : d.calls.reason ? `AI calls not on yet: ${d.calls.reason}` : null,
            ].filter(Boolean).join(' · '),
          })
        }
      }
      const sync = json.data?.aiCallsSync as { result: string; to?: string; callPhone?: string; error?: string } | null
      const engage = json.data?.guestEngage as { status: string; approval?: string; registration?: string } | null
      if (engage?.status === 'started') {
        toast.success('Contact saved · Guest Autopilot started', {
          description: [
            engage.approval === 'allowed' ? 'Guest already allows calls ✓' : 'Allow request sent to the guest',
            engage.registration === 'registered' ? 'AI calls registered' : engage.registration === 'existing' ? 'AI calls already set up' : null,
            engage.approval !== 'allowed' ? 'reminders every 24 h until they tap Allow' : null,
          ].filter(Boolean).join(' · '),
        })
      } else if (sync?.result === 'updated') {
        toast.success(`Contact saved · AI calls now dial +${sync.to}`, {
          description: 'Daily trip plan & feedback request use the new number automatically. Ask the guest to allow WhatsApp calls on it from AI Calls if needed.',
        })
      } else if (sync?.result === 'kept-different') {
        toast.success('Contact saved', { description: `AI calls are still on +${sync.callPhone} (registered for a different traveller) — change it in AI Calls if that is wrong.` })
      } else if (sync?.result === 'failed') {
        toast.warning('Contact saved, but AI calls could not be moved to the new number', { description: sync.error })
      } else {
        toast.success('Contact info updated')
      }
      setEditContactModal(false)
      setContactReachKey(k => k + 1)
      await load()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally { setSavingContact(false) }
  }

  /** Auto-save one passenger's meal chips ~0.6s after the last tap. */
  function queueMealPrefSave(passengerId: string, value: string) {
    clearTimeout(mealSaveTimers.current[passengerId])
    setMealSaveState(s => ({ ...s, [passengerId]: 'saving' }))
    mealSaveTimers.current[passengerId] = setTimeout(() => {
      delete mealSaveTimers.current[passengerId]
      mealSaveChain.current = mealSaveChain.current.then(async () => {
        try {
          const res = await fetch(`/api/bookings/${ref}/passengers`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ updates: [{ id: passengerId, mealPreference: value || null }] }),
          })
          const json = await res.json()
          if (!json.success) throw new Error(json.error)
          setMealSaveState(s => ({ ...s, [passengerId]: 'saved' }))
          toast.success('Meal preference saved — agenda updated', { id: `meal-pref-${passengerId}` })
          // Only clear the manual Save button when nothing else is still pending.
          if (Object.keys(mealSaveTimers.current).length === 0) setMealPrefsDirty(false)
        } catch (err) {
          setMealSaveState(s => ({ ...s, [passengerId]: 'error' }))
          toast.error(`Meal preference not saved — ${err instanceof Error ? err.message : 'try Save Meal Prefs'}`)
        }
      })
    }, 600)
  }

  async function saveMealPreferences() {
    setSavingMealPrefs(true)
    try {
      const updates = Object.entries(mealPrefs).map(([id, mealPreference]) => ({
        id,
        mealPreference: mealPreference || null,
      }))
      const res = await fetch(`/api/bookings/${ref}/passengers`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Meal preferences saved')
      setMealPrefsDirty(false)
      await load()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally { setSavingMealPrefs(false) }
  }

  async function openWhatsApp() {
    const { mode, settings } = await loadTestMode()
    const lead = (booking.passengers ?? []).find((p: { isLead: boolean; name: string }) => p.isLead) ?? (booking.passengers ?? [])[0]
    const firstName = (lead?.name ?? 'Guest').split(' ')[0]
    // WhatsApp goes to CUSTOMER only — never default to agent numbers
    const storedPhone = booking.contactWhatsapp ?? booking.contactPhone ?? ''
    setWaPhone(mode ? settings.testWhatsapp : storedPhone)
    setWaPdfType('confirmation')
    setWaMessage(buildConfirmationMessage(firstName))
    setWaAttachPdf(true)
    void loadWaQueue()
    setWaModal(true)
  }

  async function handleQCAutoSend() {
    setQcAutoSending(true)
    try {
      const res = await fetch(`/api/bookings/${ref}/qc-send`, { method: 'POST' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Type-1 messages sent (Email + WhatsApp)')
      await load()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Send failed')
    } finally {
      setQcAutoSending(false)
    }
  }

  /** Opens the feedback modal pre-filled with whatever was already recorded. */
  function openFeedbackModal() {
    const existing = booking?.customerFeedback ?? null
    setFeedbackRating(existing?.rating ?? 0)
    setFeedbackComment(existing?.comment ?? '')
    setFeedbackModal(true)
  }

  async function saveFeedbackAndComplete() {
    setFeedbackSaving(true)
    try {
      const res = await fetch(`/api/bookings/${ref}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: feedbackRating || null, comment: feedbackComment }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success(json.message ?? 'Trip completed and feedback saved')
      setFeedbackModal(false)
      setFeedbackRating(0)
      setFeedbackComment('')
      await load()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Save failed')
    } finally { setFeedbackSaving(false) }
  }

  async function openEmailModal() {
    const { mode, settings } = await loadTestMode()
    const agentEmail   = (booking.agentEmail   as string | null) ?? ''
    const contactEmail = (booking.contactEmail as string | null) ?? ''
    if (mode) {
      setEmailTo(settings.testEmail1)
      setEmailCc([settings.testEmail2])
    } else {
      setEmailTo(agentEmail)
      const ccList = contactEmail && contactEmail !== agentEmail ? [contactEmail] : []
      setEmailCc(ccList)
    }
    setEmailModal(true)
  }

  async function sendEmail() {
    setEmailSending(true)
    try {
      const res = await fetch(`/api/bookings/${ref}/send-agent-email`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ cc: emailCc.filter(Boolean) }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Confirmation email sent')
      setEmailModal(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Send failed')
    } finally {
      setEmailSending(false)
    }
  }

  /**
   * What the customer will actually receive. The body is fixed by the approved
   * `aahaas_booking_details` template — this mirrors it so the desk sees the real
   * message rather than one it can no longer edit. Keep in step with
   * lib/booking-details-template.ts.
   */
  function waTemplatePreview(): string {
    const lead = (booking.passengers ?? []).find((p: { isLead: boolean; name: string }) => p.isLead) ?? (booking.passengers ?? [])[0]
    const d = (v: unknown) => v ? new Date(v as string).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''
    const from = d(booking.arrivalDate), to = d(booking.departureDate)
    const dates = from && to ? (from === to ? from : `${from} to ${to}`) : (from || to || '-')
    const a = Number(booking.paxAdults ?? 0), c = Number(booking.paxChildren ?? 0), i = Number(booking.paxInfants ?? 0)
    const pax = [
      a ? `${a} Adult${a === 1 ? '' : 's'}` : '',
      c ? `${c} Child${c === 1 ? '' : 'ren'}` : '',
      i ? `${i} Infant${i === 1 ? '' : 's'}` : '',
    ].filter(Boolean).join(', ') || '-'
    const attached = waPdfType === 'full' ? 'Full Tour Details & Vouchers (PDF)' : 'Tour Confirmation (PDF)'
    const note = waNote.trim() || 'Thank you for booking with AppleHolidays.'

    return [
      '*AppleHolidays - Booking Details*',
      '',
      `Hello ${lead?.name ?? 'Guest'}, please find the attached documents for your booking ${(booking.isNumber as string) || ref}.`,
      '',
      `Travel dates: ${dates}`,
      `Passengers: ${pax}`,
      `Attached: ${attached}`,
      '',
      note,
      '',
      'Please review the attachment and reply to this message if anything needs to be corrected.',
      '',
      'AppleHolidays Operations',
    ].join('\n')
  }

  function switchWaPdfType(type: 'confirmation' | 'full') {
    const lead = (booking.passengers ?? []).find((p: { isLead: boolean; name: string }) => p.isLead) ?? (booking.passengers ?? [])[0]
    const firstName = (lead?.name ?? 'Guest').split(' ')[0]
    setWaPdfType(type)
    setWaMessage(type === 'full' ? buildFullDetailsMessage(firstName) : buildConfirmationMessage(firstName))
  }

  async function sendWhatsApp() {
    if (!waPhone.trim()) { toast.error('Enter the client phone number'); return }
    setWaSending(true)
    try {
      const lead = (booking.passengers ?? []).find((p: { isLead: boolean; name: string }) => p.isLead) ?? (booking.passengers ?? [])[0]
      const res = await fetch(`/api/bookings/${ref}/whatsapp`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to:        waPhone.replace(/\D/g, ''),
          name:      lead?.name ?? 'Guest',
          // The template body is fixed; only the note ({{6}}) is the desk's own
          // words. `message` is read solely on the free-form fallback path.
          note:      waNote.trim() || undefined,
          message:   waMessage,
          attachPdf:  waAttachPdf,
          pdfType:    waPdfType,
          fileFormat: waFileFormat,
        }),
      })
      const json = await readApiResponse(res)
      if (!json.success) throw new Error(json.error)
      toast.success(json.message || 'Sent!')
      await loadWaQueue()
      setWaModal(false)
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Send failed')
    } finally { setWaSending(false) }
  }

  // Tour Confirmations queued (waiting for the customer to reply) for this booking.
  async function loadWaQueue() {
    try {
      const res = await fetch(`/api/bookings/${ref}/whatsapp-queue`)
      const json = await res.json()
      if (json.success) setWaQueue(json.data?.queued ?? [])
    } catch { /* non-fatal — indicator just won't show */ }
  }

  // Cancel a queued confirmation so it won't send when the customer replies.
  async function cancelWaQueued(id: string) {
    try {
      const res = await fetch(`/api/bookings/${ref}/whatsapp-queue?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error)
      toast.success('Queued message cancelled')
      await loadWaQueue()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Could not cancel')
    }
  }

  return (
    <div>
      <Header
        title={`Booking ${ref}`}
        subtitle={amended
          ? <>
              {(booking.agent as string) ?? ''} · <b className="text-amber-700">Amended (V{amended.version})
              {String(amended.orderId) !== ref && <> · now order <span className="font-mono">{amended.orderId}</span></>}
              {amended.quotationNo && <> · <span className="font-mono">{amended.quotationNo}</span></>}</b>
            </>
          : (booking.agent as string) ?? ''}
        actions={
          <div className="flex items-center gap-2">
            <ThemeSwitch theme={theme} onToggle={toggleTheme} />
            <RaiseIssueButton bookingRef={ref} />
          </div>
        }
      />

      {/* Cancelled bookings stay fully readable, but the whole page is visually
          shaded and red-marked so nobody mistakes them for live work. */}
      <div className={cn(
        // lg: right padding clears the fixed section rail (SectionNav), which
        // otherwise sits on top of the cards' right edge.
        'p-8 lg:pr-[4.75rem] space-y-6',
        isCancelled && 'bg-slate-100/70 [&>*:not(:first-child):not([data-cancel-banner])]:opacity-75 [&>*:not(:first-child):not([data-cancel-banner])]:grayscale-[45%]',
        versionState === 'superseded' && cn(
          'bg-violet-50/40 [&>*:not([data-version-banner])]:pointer-events-none [&>*:not([data-version-banner])]:select-none [&>*:not([data-version-banner])]:transition-all',
          versionPeek
            ? '[&>*:not([data-version-banner])]:opacity-80 [&>*:not([data-version-banner])]:grayscale-[60%]'
            : '[&>*:not([data-version-banner])]:opacity-50 [&>*:not([data-version-banner])]:blur-[3px] [&>*:not([data-version-banner])]:grayscale',
        ),
      )}>

        {/* Aahaas B2C store versions: replaced → banner + locked page; active →
            version timeline and the previous booking's details. Sits first so
            it is never under the blur. */}
        {(booking as any)?.isB2c && (
          <B2cVersionPanel
            bookingRef={ref}
            onState={(s) => { setVersionState(s); setVersionPeek(false) }}
            onAmended={setAmended}
            peeking={versionPeek}
            onPeek={setVersionPeek}
            onChange={load}
          />
        )}

        {/* Shared Test Bookings register: banner when marked, a small
            "Mark as test" control for the roles that may use it. */}
        <TestBookingBanner bookingRef={ref} />
        <AgendaAmendmentAlert key={String((booking as any)?.updatedAt ?? "")} bookingRef={ref} showChartLink
          onAsReview={!isVnGroundLimited && !(booking as any)?.isB2c && canEditBooking
            ? () => window.dispatchEvent(new CustomEvent('ops:as-review'))
            : () => toast.info('Apple System review is not available for this booking here')} />

        {/* Aahaas B2C: the store amended this booking (a new store order) and it
            was applied here — flagged until somebody has checked it. */}
        {(booking as any)?.isB2c && <B2cAmendmentAttention bookingRef={ref} onChange={load} />}
        {booking && !(booking as any)?.isB2c && <AsHeldAmendment bookingRef={ref} onChange={load} />}

        {isCancelled && (
          <div data-cancel-banner className="relative overflow-hidden rounded-xl border-2 border-red-300 bg-gradient-to-r from-red-50 via-rose-50 to-red-50 p-5 shadow-sm">
            <div
              className="pointer-events-none absolute inset-0 opacity-[0.07]"
              style={{ backgroundImage: 'repeating-linear-gradient(45deg,#dc2626 0 12px,transparent 12px 24px)' }}
            />
            <div className="relative flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-600 text-white shadow">
                <XCircle className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-base font-extrabold uppercase tracking-[0.18em] text-red-700">
                  Booking Cancelled
                </p>
                <p className="mt-1 text-sm text-red-800/90">
                  {(booking as any).cancellationReason || 'No reason recorded.'}
                </p>
                <p className="mt-1.5 text-xs text-red-600/80">
                  Cancelled by <strong>{(booking as any).cancelledByName ?? 'Unknown'}</strong>
                  {(booking as any).cancelledByEmail ? ` (${(booking as any).cancelledByEmail})` : ''}
                  {(booking as any).cancelledAt ? ` on ${formatDateTime((booking as any).cancelledAt)}` : ''}
                  {' '}· This booking is view-only and hidden from active operations lists.
                </p>

                {/* Whether this cancellation can still be reversed — or sealed
                    so it never can. The server decides; this only draws it. */}
                <CancellationRecoveryPanel bookingRef={ref} role={role} onDone={load} />
              </div>
            </div>
          </div>
        )}

        {/* Cancellation requested — held until the accounts team signs off. */}
        {isPendingCancel && (
          <div className="relative overflow-hidden rounded-xl border-2 border-orange-300 bg-gradient-to-r from-orange-50 via-amber-50 to-orange-50 p-5 shadow-sm">
            <div
              className="pointer-events-none absolute inset-0 opacity-[0.07]"
              style={{ backgroundImage: 'repeating-linear-gradient(45deg,#ea580c 0 12px,transparent 12px 24px)' }}
            />
            <div className="relative flex flex-col sm:flex-row sm:items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-orange-500 text-white shadow">
                <XCircle className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-base font-extrabold uppercase tracking-[0.18em] text-orange-700">
                  Pending Approval — Accounts Team (Cancelling)
                </p>
                <p className="mt-1 text-sm text-orange-900/90">
                  {(booking as any).cancellationReason || 'No reason recorded.'}
                </p>
                <p className="mt-1.5 text-xs text-orange-700/80">
                  Requested by <strong>{(booking as any).cancelledByName ?? 'Unknown'}</strong>
                  {(booking as any).cancelledByEmail ? ` (${(booking as any).cancelledByEmail})` : ''}
                  {(booking as any).cancelRequestedAt ? ` on ${formatDateTime((booking as any).cancelRequestedAt)}` : ''}
                  {' '}· The booking is <strong>not cancelled yet</strong>. It stays at{' '}
                  {STATUS_LABELS[((booking as any).cancelPrevStatus ?? 'BT_CONFIRMED') as BookingStatus]}{' '}
                  until the accounts team approves or rejects.
                </p>

                {Array.isArray((booking as any).cancellationFees) && (booking as any).cancellationFees.length > 0 && (
                  <div className="mt-4 rounded-lg border border-orange-200 bg-white/80 px-4 py-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-orange-700">Cancellation Fees</p>
                    <ul className="mt-1.5 space-y-1">
                      {((booking as any).cancellationFees as { note: string; amount: number }[]).map((fee, i) => (
                        <li key={i} className="flex items-center justify-between gap-3 text-sm text-slate-700">
                          <span className="min-w-0 truncate">{fee.note || '—'}</span>
                          <span className="shrink-0 font-medium">{formatCurrency(fee.amount, (booking as any).currency ?? 'USD')}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2 flex items-center justify-between border-t border-orange-200 pt-1.5 text-sm font-bold text-slate-900">
                      <span>Total Cancellation Fee</span>
                      <span>{formatCurrency((booking as any).cancellationFeeTotal, (booking as any).currency ?? 'USD')}</span>
                    </div>
                  </div>
                )}

                <div className="mt-4 rounded-lg border border-orange-200 bg-white/80 px-4 py-3">
                  <p className="text-xs leading-relaxed text-slate-600">
                    The decision is made by the accounts team in the <strong>Apple Accounts</strong>
                    {' '}system (Cancellation Management). Once they approve, this booking moves to
                    {' '}<strong>Confirmed Cancellation</strong> and the cancellation notice is emailed
                    {' '}automatically. If they reject it, the booking returns to its previous status.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        <SectionNav />

        {/* Hotel Only — states the contract before the reader notices the
            itinerary, agenda and QC panels are missing further down. */}
        <HotelOnlyBanner state={booking as { hotelOnly?: boolean | null; hotelOnlyAt?: string | null; hotelOnlyBy?: string | null; hotelOnlyNote?: string | null }} />
        <FlightOnlyBanner state={booking as { flightOnly?: boolean | null; flightOnlyAt?: string | null; flightOnlyBy?: string | null; flightOnlyNote?: string | null }} />
        <ActivityOnlyBanner state={booking as { activityOnly?: boolean | null; activityOnlyAt?: string | null; activityOnlyBy?: string | null; activityOnlyNote?: string | null }} />

        {/* Lifecycle + status */}
        <section data-nav="Overview & Status" data-nav-icon="overview">
        <Card className="relative overflow-hidden p-5 sm:p-6">
          {/* thin brand accent along the top edge */}
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-amber-400 via-rose-400 to-violet-500" />
          <span aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-violet-100/40 blur-3xl" />
          <div className="relative grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 mb-3 flex-wrap">
                <span className="bk-ref text-3xl font-black font-mono tracking-tight">{booking.bookingRef as string}</span>
                <SectionLogsButton bookingRef={ref} section="overview" />
                {/* Version selector — shows the active version; admins can switch */}
                {(() => {
                  const versions = ((booking as any).versions ?? []) as { versionNo: number; source?: string | null; createdAt?: string; amendmentNote?: string | null }[]
                  const active = Number((booking as any).version ?? 1)
                  const isSA = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)
                  const canSwitch = isSA && versions.length > 1
                  return (
                    <div className="relative">
                      <button
                        type="button"
                        disabled={!canSwitch}
                        onClick={() => canSwitch && setVersionMenuOpen(o => !o)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${canSwitch ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100 cursor-pointer' : 'bg-slate-100 text-slate-600 border-slate-200'}`}
                        title={canSwitch ? 'Switch active version' : `Version ${active}`}
                      >
                        <History className="w-3 h-3" /> V{active}
                        {canSwitch && <ChevronDown className="w-3 h-3" />}
                      </button>
                      {versionMenuOpen && canSwitch && (
                        <>
                          <div className="fixed inset-0 z-10" onClick={() => setVersionMenuOpen(false)} />
                          <div className="absolute left-0 mt-1 z-20 w-64 bg-white rounded-lg shadow-lg border border-slate-200 py-1 max-h-72 overflow-auto">
                            <div className="px-3 py-1.5 text-[11px] uppercase tracking-wide text-slate-400 font-semibold">Versions</div>
                            {versions.map(v => (
                              <button
                                key={v.versionNo}
                                type="button"
                                disabled={v.versionNo === active}
                                onClick={() => { setRestoreTarget(v.versionNo); setVersionMenuOpen(false) }}
                                className={`w-full text-left px-3 py-2 text-sm flex items-center justify-between gap-2 ${v.versionNo === active ? 'bg-indigo-50 cursor-default' : 'hover:bg-slate-50 cursor-pointer'}`}
                              >
                                <span className="flex flex-col">
                                  <span className="font-semibold text-slate-800">V{v.versionNo}{v.versionNo === active && <span className="ml-1.5 text-[10px] text-indigo-600 font-bold">ACTIVE</span>}</span>
                                  <span className="text-[11px] text-slate-400">
                                    {v.createdAt ? formatDate(v.createdAt) : ''}{v.source ? ` · ${v.source}` : ''}
                                  </span>
                                </span>
                                {v.versionNo !== active && <RotateCcw className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  )
                })()}
                {(booking as any).cntlNumber && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-mono font-semibold bg-violet-50 text-violet-700 border border-violet-200">
                      <Ticket className="w-3 h-3" /> CNTL: {(booking as any).cntlNumber}
                    </span>
                  )}
                {booking.isNumber && (
                  <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                    <Ticket className="w-3 h-3" /> IS: {booking.isNumber as string}
                  </span>
                )}
                {booking.agentBookingId && (
                  <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded">
                    <UserCheck className="w-3 h-3" /> Agent: {booking.agentBookingId as string}
                  </span>
                )}
                <StatusBadge
                  status={status}
                  departureDate={booking.departureDate as string}
                  hasCustomerReview={hasGuestFeedback}
                />
                <BookingOriginBadge origin={bookingOrigins[ref]} loading={bookingOriginLoading} size="md" />
                {hotelOnly && <HotelOnlyChip />}
                {flightOnly && <FlightOnlyChip />}
                {activityOnly && <ActivityOnlyChip />}
                {/* Agent-portal flight order (lib/b2b-flight-only.ts): no auto WhatsApp / AI calls. */}
                {(booking as any).b2bFlightOnly && (
                  <span
                    title="Special B2B flight-only booking (agent portal) — no automatic WhatsApp messages or AI calls"
                    className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-gradient-to-r from-sky-50 to-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-sky-700">
                    <Plane className="w-3 h-3" /> B2B Flight only
                  </span>
                )}
                {/* Sold inside D-4. Renders nothing on a normally-booked file,
                    and needs no query — the rule is `createdAt` vs `arrivalDate`
                    and both are already here. See `lib/last-minute-shared.ts`. */}
                <LastMinuteBadge
                  size="full"
                  createdAt={booking.createdAt as string}
                  arrivalDate={booking.arrivalDate as string}
                  status={status}
                />
                {booking.operationCountry && (
                  <span className={`text-xs px-2.5 py-1 rounded-full font-semibold border ${
                    booking.operationCountry === 'VIETNAM'            ? 'bg-red-50 text-red-600 border-red-200' :
                    booking.operationCountry === 'SRILANKA'           ? 'bg-yellow-50 text-yellow-700 border-yellow-200' :
                    booking.operationCountry === 'SINGAPORE'          ? 'bg-blue-50 text-blue-600 border-blue-200' :
                    booking.operationCountry === 'MALAYSIA'           ? 'bg-emerald-50 text-emerald-600 border-emerald-200' :
                    booking.operationCountry === 'SINGAPORE_MALAYSIA' ? 'bg-blue-50 text-blue-600 border-blue-200' :
                    'bg-slate-100 text-slate-500 border-slate-200'
                  }`}>
                    <span className="inline-flex items-center gap-1">
                      <CountryFlag country={booking.operationCountry} className="w-4 h-3" />
                      {countryLabel(booking.operationCountry as import('@/lib/country-detection').OperationCountry)}
                    </span>
                  </span>
                )}
                {Boolean(booking.amendmentNote) && (
                  <span className="text-xs bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full font-medium">
                    {String(booking.amendmentNote)}
                  </span>
                )}
              </div>
              {/* Lead passenger — directly under the reference / IS number, at
                  the size of a name people say out loud on every call. */}
              <LeadGuestCard passengers={passengers} />
              {/* Trip at a glance — four tiles instead of a grey sentence */}
              {(() => {
                const arr = booking.arrivalDate ? new Date(booking.arrivalDate as string) : null
                const dep = booking.departureDate ? new Date(booking.departureDate as string) : null
                const nights = arr && dep ? Math.max(0, Math.round((dep.getTime() - arr.getTime()) / 86_400_000)) : null
                const adults = Number(booking.paxAdults ?? 0), kids = Number(booking.paxChildren ?? 0), infants = Number(booking.paxInfants ?? 0)
                const urgent = daysUntil > 0 && daysUntil <= 7, soon = daysUntil > 7 && daysUntil <= 21
                const tile = 'rounded-xl border px-3 py-2 min-w-0'
                const lbl = 'flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em]'
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className={`${tile} border-sky-100 bg-gradient-to-br from-sky-50 to-white`}>
                      <p className={`${lbl} text-sky-500`}><Calendar className="w-3 h-3" /> Travel</p>
                      <p className="mt-0.5 text-sm font-semibold leading-snug text-slate-800" title={`${formatDate(booking.arrivalDate as string)} → ${formatDate(booking.departureDate as string)}`}>
                        <span className="whitespace-nowrap">{formatDate(booking.arrivalDate as string)} →</span>{' '}
                        <span className="whitespace-nowrap">{formatDate(booking.departureDate as string)}</span>
                      </p>
                      {nights !== null && <p className="text-[11px] text-slate-400 flex items-center gap-1"><Moon className="w-3 h-3" /> {nights} night{nights === 1 ? '' : 's'}</p>}
                    </div>
                    <div className={`${tile} border-violet-100 bg-gradient-to-br from-violet-50 to-white`}>
                      <p className={`${lbl} text-violet-500`}><Users className="w-3 h-3" /> Travellers</p>
                      <p className="mt-0.5 text-sm font-semibold text-slate-800">{adults + kids + infants} pax</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {adults} adult{adults === 1 ? '' : 's'}{kids > 0 ? ` · ${kids} child${kids === 1 ? '' : 'ren'}` : ''}{infants > 0 ? ` · ${infants} inf` : ''}
                      </p>
                    </div>
                    <div className={`${tile} border-emerald-100 bg-gradient-to-br from-emerald-50 to-white`}>
                      <p className={`${lbl} text-emerald-600`}><CreditCard className="w-3 h-3" /> Value</p>
                      <p className="mt-0.5 text-sm font-semibold text-slate-800 truncate">{formatCurrency(booking.quotedTotal as string, booking.currency as string)}</p>
                      <p className="text-[11px] text-slate-400">quoted total</p>
                    </div>
                    <div className={`${tile} ${
                      urgent ? 'border-red-200 bg-gradient-to-br from-red-50 to-white'
                      : soon ? 'border-orange-200 bg-gradient-to-br from-orange-50 to-white'
                      : 'border-slate-200 bg-gradient-to-br from-slate-50 to-white'}`}>
                      <p className={`${lbl} ${urgent ? 'text-red-500' : soon ? 'text-orange-500' : 'text-slate-400'}`}><Clock className="w-3 h-3" /> Departs in</p>
                      <p className={`mt-0.5 text-sm font-bold ${urgent ? 'text-red-600' : soon ? 'text-orange-600' : 'text-slate-800'}`}>
                        {daysUntil > 0 ? `T−${daysUntil} day${daysUntil === 1 ? '' : 's'}` : daysUntil === 0 ? 'Today' : 'Underway / past'}
                      </p>
                      {urgent && <span className="relative mt-0.5 flex h-1.5 w-12 overflow-hidden rounded-full bg-red-100"><span className="absolute inset-y-0 left-0 bg-red-500 animate-pulse" style={{ width: `${Math.max(10, (1 - daysUntil / 7) * 100)}%` }} /></span>}
                      {!urgent && <p className="text-[11px] text-slate-400">{soon ? 'getting close' : daysUntil > 0 ? 'plenty of time' : ''}</p>}
                    </div>
                  </div>
                )
              })()}
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {/* Who filed this, when, and where it came in from. Derived
                    rather than read off `createdBy`, because most files here
                    are written by a pipeline under an automation account —
                    see `lib/booking-origin.ts`. */}
                <BookingOriginChip bookingRef={booking.bookingRef as string} />
                {daysUntil <= 21 && daysUntil > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-600">
                    <AlertTriangle className="w-3 h-3" /> Cancellation penalty window · 100% charge
                  </span>
                )}
              </div>
            </div>

            {/* Action buttons — grouped so the eye finds the right one */}
            <div className="min-w-0 space-y-2">
              <ActionGroup label="Workflow" icon={Zap} tone="brand">
              {/* QA 19 Dec: QC in a few clicks — runs the remaining Workflow steps
                  (up to QC2 Pass) through their own endpoints in one go. First in the row:
                  after the single-step buttons it was overlooked (QA 31 Dec). */}
              {!isCancelled && !isPendingCancel && (
                <QcFastTrack bookingRef={ref} status={status} role={role} onDone={load} />
              )}

              {transitions.map(t => {
                // New step-through statuses use the advance-status endpoint
                // QC1_PASS and QC2_PASS are auto-triggered — never show as manual buttons
                const ADVANCE_STEPS: BookingStatus[] = [
                  'TE_REVIEWED', 'DRIVER_ALLOCATED',
                  'TICKETS_ISSUED', 'MSG_SENT_CUSTOMER', 'FEEDBACK_DONE',
                ]

                const isAdvanceStep = ADVANCE_STEPS.includes(t.to)
                const isComplete = t.to === 'COMPLETED'

                const key = t.to === 'CHANGE_REQUESTED' ? 'change-request'
                  : t.from === 'CHANGE_REQUESTED' && t.to === 'BT_CONFIRMED' ? 'resubmit'
                  : t.to === 'GT_REVIEW' ? 'submit-ground'
                  : t.to === 'BT_CONFIRMED' ? 'confirm'
                  : t.to === 'GT_VERIFIED' ? 'verify'
                  : t.to === 'OPERATIONS_READY' ? 'mark-operations-ready'
                  : t.to === 'CLIENT_LIVE' ? 'client-live'
                  : t.to === 'IN_PROGRESS' ? 'in-progress'
                  : isAdvanceStep ? `advance-step-${t.to}`
                  : isComplete ? 'complete-feedback'
                  : ''

                if (!key) return null

                const needsNote = ['change-request', 'resubmit'].includes(key)
                const isTeConfirm = key === 'verify'

                return (
                  <Button
                    key={t.to}
                    variant={t.to === 'CHANGE_REQUESTED' ? 'danger' : 'primary'}
                    size="sm"
                    loading={actionLoading === key}
                    className={isTeConfirm ? '!bg-emerald-600 !border-emerald-700 hover:!bg-emerald-700 font-bold tracking-wide' : undefined}
                    onClick={() => {
                      if (needsNote || isTeConfirm) {
                        setPendingAction(key); setNote(''); setChangeModal(true)
                      } else if (isAdvanceStep && t.to === 'FEEDBACK_DONE') {
                        // Feedback Done → open feedback modal so user can write + complete
                        openFeedbackModal()
                      } else if (isAdvanceStep) {
                        doTransition('advance-status', { to: t.to })
                      } else if (isComplete) {
                        openFeedbackModal()
                      } else {
                        doTransition(key)
                      }
                    }}
                  >
                    {isTeConfirm ? '✓ Client Confirm' : t.label}
                  </Button>
                )
              })}

              {/* Get Feedback — always visible after trip is in operational post-phase */}
              {!isVnGroundLimited && (['MSG_SENT_CUSTOMER', 'FEEDBACK_DONE', 'QC2_PASS', 'COMPLETED'] as string[]).includes(status) && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="!bg-yellow-50 !border-yellow-300 !text-yellow-800 hover:!bg-yellow-100"
                  onClick={openFeedbackModal}
                >
                  ⭐ Get Feedback
                </Button>
              )}

              {/* Cancel */}
              {!['COMPLETED', 'CANCELLED', 'PENDING_CANCELLATION'].includes(status) && CAN_CANCEL_ROLES.includes(role) && (
                <Button variant="danger" size="sm"
                  onClick={() => { setCancelReason(DEFAULT_CANCEL_REASON); setCancelModal(true) }}>
                  <XCircle className="w-4 h-4 mr-1" /> Cancel Booking
                </Button>
              )}

              {/* Full cancel — skips the accounts queue and seals the booking
                  against recovery. Draws itself only when Settings offers it
                  and this role is in the audience. */}
              {!['COMPLETED', 'CANCELLED', 'PENDING_CANCELLATION'].includes(status) && (
                <FullCancelButton bookingRef={ref} role={role} onDone={load} />
              )}
              {['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && !['COMPLETED'].includes(status) && (
                <button
                  onClick={() => setDeleteVerify(true)}
                  className="btn btn-sm bg-red-50 text-red-600 border border-red-200 hover:bg-red-100"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              )}
              </ActionGroup>

              <ActionGroup label="Open & manage" icon={LayoutGrid} tone="slate">
              {/* OneDrive folder link + assignment */}
              {booking.onedriveFolderUrl ? (
                <div className="flex items-center gap-1">
                  <a
                    href={String(booking.onedriveFolderUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-sm bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 flex items-center gap-1.5"
                  >
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M20.5 10.6A4.5 4.5 0 0 0 16.5 7a4.5 4.5 0 0 0-4.35 3.4A3 3 0 0 0 9 13a3 3 0 0 0 3 3h8.5a2.5 2.5 0 0 0 0-5h-.5a4.5 4.5 0 0 0-.5-0.4z"/>
                    </svg>
                    Drive
                  </a>
                  {['BT_USER', 'GT_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                    <button
                      onClick={() => setFolderEditOpen(true)}
                      className="btn btn-sm btn-secondary px-1.5"
                      title="Change folder"
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ) : (
                ['BT_USER', 'GT_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                  <button
                    onClick={() => setFolderEditOpen(true)}
                    className="btn btn-sm bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 flex items-center gap-1.5"
                  >
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M20.5 10.6A4.5 4.5 0 0 0 16.5 7a4.5 4.5 0 0 0-4.35 3.4A3 3 0 0 0 9 13a3 3 0 0 0 3 3h8.5a2.5 2.5 0 0 0 0-5h-.5a4.5 4.5 0 0 0-.5-0.4z"/>
                    </svg>
                    Assign Drive Folder
                  </button>
                )
              )}

              {/* Hotel Only — set or lift the mark that waives most of the checklist */}
              <HotelOnlyButton
                bookingRef={ref}
                state={booking as { hotelOnly?: boolean | null; hotelOnlyAt?: string | null; hotelOnlyBy?: string | null; hotelOnlyNote?: string | null }}
                disabled={!canSetHotelOnly}
                flightOnly={flightOnly || activityOnly}
                onChanged={load}
              />

              {/* Flight Only — the mirror mark: air tickets only */}
              <FlightOnlyButton
                bookingRef={ref}
                state={booking as { flightOnly?: boolean | null; flightOnlyAt?: string | null; flightOnlyBy?: string | null; flightOnlyNote?: string | null }}
                disabled={!canSetHotelOnly}
                hotelOnly={hotelOnly || activityOnly}
                onChanged={load}
              />

              {/* Activity Only — activities, no hotels or flights */}
              <ActivityOnlyButton
                bookingRef={ref}
                state={booking as { activityOnly?: boolean | null; activityOnlyAt?: string | null; activityOnlyBy?: string | null; activityOnlyNote?: string | null }}
                disabled={!canSetHotelOnly}
                otherMark={hotelOnly || flightOnly}
                onChanged={load}
              />

              {/* Links to sub-pages — a Hotel Only file has no agenda or tickets */}
              {!hoWaives('agenda') && (
                <Link href={`/dashboard/bookings/${ref}/agenda`} className="btn btn-secondary btn-sm">
                  <MapPin className="w-3.5 h-3.5" /> Agenda
                </Link>
              )}
              {!hoWaives('tickets') && (
                <Link href={`/dashboard/bookings/${ref}/tickets`} className="btn btn-secondary btn-sm">
                  <Ticket className="w-3.5 h-3.5" /> Tickets
                </Link>
              )}
              {/* Drivers — GT can assign drivers from the Agenda page */}
              {!hoWaives('drivers') && ['GT_USER', 'GT_VN_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                <Link
                  href={`/dashboard/bookings/${ref}/agenda`}
                  className={`btn btn-sm ${
                    ['OPERATIONS_READY', 'CLIENT_LIVE', 'IN_PROGRESS'].includes(status)
                      ? 'bg-blue-600 text-white hover:bg-blue-700 border border-blue-700'
                      : 'btn-secondary'
                  }`}
                >
                  <UserCheck className="w-3.5 h-3.5" /> Drivers
                </Link>
              )}
              {['BT_USER', 'AC_USER', 'TE_USER', 'GT_VN_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                <Link href={`/dashboard/bookings/${ref}/pnl`} className="btn btn-secondary btn-sm">
                  <TrendingUp className="w-3.5 h-3.5" /> P&amp;L
                </Link>
              )}
              {/* Check List — the Vietnam desk's costing sheet (vendors, unit price x qty, paid, margin) */}
              {booking.operationCountry === 'VIETNAM' && canViewChecklist(role) && (
                <button
                  onClick={() => {
                    // Jump to the Checklist VN panel further down this page.
                    // Fall back to the costing modal if the panel isn't rendered.
                    const el = document.getElementById('checklist-vn')
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    else setChecklistOpen(true)
                  }}
                  className="btn btn-sm bg-gradient-to-r from-rose-600 to-amber-500 text-white border border-rose-700 hover:from-rose-700 hover:to-amber-600 flex items-center gap-1.5 shadow-sm"
                  title="Go to the Checklist VN section of this booking"
                >
                  <ListChecks className="w-3.5 h-3.5" /> Check List
                </button>
              )}
              {canEditBooking && (
                <button onClick={openEditBooking} className="btn btn-secondary btn-sm">
                  <Edit2 className="w-3.5 h-3.5" /> Edit
                </button>
              )}
              {/* Aahaas B2C store order: refresh from the store as a new version */}
              {!isVnGroundLimited && (booking as any).isB2c && (
                <B2cUpdateActions
                  bookingRef={ref}
                  canUpdate={canEditBooking}
                  onUpdated={load}
                />
              )}
              {/* AppleSystem: re-pull the itinerary, or inspect the raw upstream payload */}
              {!isVnGroundLimited && !(booking as any).isB2c && (
              <AppleSystemActions
                bookingRef={ref}
                isNumber={booking.isNumber as string | null}
                canRefetch={canEditBooking}
                canViewRaw={['BT_USER', 'GT_USER', 'GT_TE_USER', 'TE_USER', 'AC_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)}
                onRefetched={load}
              />
              )}
              {['BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                <Link href={`/print/booking/${ref}`} target="_blank" className="btn btn-secondary btn-sm">
                  <FileText className="w-3.5 h-3.5" /> PDF
                </Link>
              )}
              </ActionGroup>

              <ActionGroup label="Reach out" icon={Megaphone} tone="green">
              {['BT_USER', 'GT_USER', 'GT_VN_USER', 'GT_TE_USER', 'TE_USER', 'AC_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                <button
                  onClick={async () => {
                    try {
                      const res = await fetch(`/api/bookings/${ref}/portal-link`)
                      const json = await res.json()
                      if (!json.success) throw new Error(json.error)
                      const url = `${window.location.origin}${json.data.path}`
                      await navigator.clipboard.writeText(url)
                      toast.success('Customer portal link copied! 🔗 Share it with the traveller — no login needed.')
                    } catch {
                      toast.error('Could not generate portal link')
                    }
                  }}
                  className="btn btn-sm bg-brand-600 text-white border border-brand-700 hover:bg-brand-700 flex items-center gap-1.5"
                  title="Copy a no-login link the customer can open to view their whole trip"
                >
                  <Copy className="w-3.5 h-3.5" /> Portal Link
                </button>
              )}
              {['TE_USER', 'BT_USER', 'GT_VN_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                <button
                  onClick={openWhatsApp}
                  className="btn btn-sm bg-green-600 text-white border border-green-700 hover:bg-green-700 flex items-center gap-1.5"
                  title={waQueue.length > 0 ? `${waQueue.length} message(s) queued — waiting for the customer to reply` : undefined}
                >
                  <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                  {waQueue.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 text-amber-900 text-[10px] font-bold px-1.5 py-0.5 leading-none">
                      <Clock className="w-3 h-3" /> {waQueue.length}
                    </span>
                  )}
                </button>
              )}
              {/* Driver Brief — reads the file to the driver one screen at a time.
                  Hidden on a Hotel Only file: there is no driver to brief. */}
              {!hoWaives('drivers') && ['GT_USER', 'GT_VN_USER', 'GT_TE_USER', 'TE_USER', 'BT_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                <button
                  onClick={() => setDriverBriefOpen(true)}
                  className="btn btn-sm bg-teal-600 text-white border border-teal-700 hover:bg-teal-700 flex items-center gap-1.5"
                  title="Open the driver brief — the whole file, slide by slide, with the driver's number to dial"
                >
                  <Headphones className="w-3.5 h-3.5" /> Driver Brief
                </button>
              )}
              {/* Mail Box — write to this booking's agent from a template, with
                  the internal team copied and the replies kept on the thread. */}
              {canUseMailbox(role) && (
                <button
                  onClick={() => setMailBoxOpen(true)}
                  className="btn btn-sm bg-indigo-600 text-white border border-indigo-700 hover:bg-indigo-700 flex items-center gap-1.5"
                  title="Open Mail Box — send a templated mail to the agent and read their replies"
                >
                  <Mail className="w-3.5 h-3.5" /> Mail Box
                </button>
              )}
              {['TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                <button
                  onClick={async () => { await loadTestMode(); setAiCallsModal(true) }}
                  className="btn btn-sm bg-violet-600 text-white border border-violet-700 hover:bg-violet-700 flex items-center gap-1.5"
                >
                  <Phone className="w-3.5 h-3.5" /> AI Calls &amp; Feedback
                </button>
              )}
              {['TE_USER', 'GT_TE_USER','SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                <button
                  onClick={openEmailModal}
                  className="btn btn-sm bg-blue-600 text-white border border-blue-700 hover:bg-blue-700 flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" /> Send Email
                </button>
              )}
              </ActionGroup>
            </div>
          </div>

          {/* Guest connect — the WhatsApp number and what the system does with it,
              side by side across the full width instead of stacked in a corner. */}
          {canViewClientDetails && (
            <div className="relative mt-5 grid gap-3 lg:grid-flow-col lg:auto-cols-fr items-stretch">
              <div className="min-w-0">
                <GuestWhatsAppHero
                  bookingRef={ref}
                  whatsapp={(booking.contactWhatsapp as string | null) ?? null}
                  phone={(booking.contactPhone as string | null) ?? null}
                  leadName={((booking.passengers ?? []) as { isLead?: boolean; name?: string }[]).find(p => p.isLead)?.name ?? null}
                  candidates={[
                    { label: 'Guest phone', value: String(booking.contactPhone ?? '') },
                    ...((booking.passengers ?? []) as { isLead?: boolean; name?: string; contact?: string | null }[])
                      .filter(p => p.contact)
                      .sort((a, b) => Number(!!b.isLead) - Number(!!a.isLead))
                      .map(p => ({ label: p.isLead ? 'Lead passenger' : (p.name?.split(' ')[0] ?? 'Passenger'), value: String(p.contact) })),
                  ]}
                  hint={guestPhoneHint}
                  canEdit={canEditContacts}
                  onSaved={async () => { setContactReachKey(k => k + 1); await load() }}
                />
              </div>
              <div className="min-w-0 empty:hidden">
                <GuestAutopilot
                  bookingRef={ref}
                  hasWhatsapp={checkPhone(booking.contactWhatsapp as string | null, guestPhoneHint).state === 'valid'}
                  canEdit={canEditContacts}
                  reloadKey={contactReachKey}
                />
              </div>
            </div>
          )}

          {/* Operation Checklist */}
          <OperationChecklist
            status={status}
            hasPnl={!!(pnl && (booking.pnl as any)?.lineItems?.length > 0)}
            extPnlLinked={extPnlLinked}
            tickets={(booking.tickets as any[]) ?? []}
            agendaItems={(booking.tourAgenda as any)?.items ?? []}
            hotelOnly={hotelOnly}
            flightOnly={flightOnly}
            accommodationCount={accommodations.length}
            flightCount={flights.length}
            journeyQc={journeyQc}
          />
        </Card>
        </section>

        {/* Trip Journey — the condition-based flow (Confirmed → Reconfirmed → QC1 →
            QC2 → Ready → On Ground → Feedback → Completed), worked out from what
            really happened. Read-only apart from manual marks; the classic
            Workflow buttons above are untouched. */}
        <section data-nav="Trip Journey" data-nav-icon="checklist">
          <TripJourneyPanel bookingRef={ref} onJourney={onJourney} />
        </section>

        {/* TC Confirmation Details — always shown */}
        <section data-nav="Tour Confirmation" data-nav-icon="shield">
        <Card className="p-5">
          <div className="flex items-center gap-2 mb-4">
            <Shield className="w-4 h-4 text-brand-400" />
            <h3 className="text-sm font-semibold text-slate-900">Tour Confirmation Details</h3>
            {['BT_USER', 'GT_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && !tcEditOpen && (
              <button
                onClick={() => {
                  setTcEditForm({
                    isNumber:       String(booking?.isNumber ?? ''),
                    agentBookingId: String(booking?.agentBookingId ?? ''),
                    cntlNumber:     String(booking?.cntlNumber ?? ''),
                    bookingRef:     ref,
                  })
                  setTcEditOpen(true)
                }}
                className="ml-1 p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                title="Edit identifiers"
              >
                <Edit2 className="w-3.5 h-3.5" />
              </button>
            )}
            {/* Inline country selector — always editable */}
            <div className="ml-auto flex items-center gap-1.5">
              {(booking as any).isB2c && canEditBooking && (
                <button
                  type="button"
                  disabled={destBusy}
                  title="Read every line of the store order (products, hotels, transfers, flights) and let AI work out the real country and cities"
                  onClick={async () => {
                    setDestBusy(true)
                    try {
                      const res = await fetch(`/api/bookings/${ref}/b2c-destination`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ mode: 'detect' }),
                      })
                      const json = await res.json()
                      if (!json.success) throw new Error(json.error)
                      const p = json.data
                      if (!p.ok) { toast.error(`AI could not decide: ${p.reason}`); return }
                      const lines = [
                        `AI destination (${Math.round(p.plan.confidence * 100)}% confident)`,
                        '',
                        `Country:     ${p.current.operationCountry ?? '— not set —'}  →  ${p.plan.operationCountry ?? '— none —'}`,
                        `Destination: ${p.current.tourDestination ?? '—'}  →  ${p.plan.tourDestination ?? '—'}`,
                        '',
                        'Route: ' + p.plan.stops.map((s: any) => `${s.city}${s.nights ? ` (${s.nights}n)` : ''}`).join(' → '),
                        ...(p.hotelChanges.length
                          ? ['', p.hotelsLocked ? 'Hotel cities (LOCKED — will not change):' : 'Hotel cities:',
                             ...p.hotelChanges.map((h: any) => `  ${h.hotel}: ${h.from || '—'} → ${h.to}`)]
                          : []),
                        ...(p.plan.conflicts.length
                          ? ['', 'Store data that looked wrong:', ...p.plan.conflicts.slice(0, 5).map((c: any) => `  • ${c.issue}`)]
                          : []),
                        '', p.plan.reasoning, '', 'Apply these changes?',
                      ]
                      if (!window.confirm(lines.join('\n'))) return
                      const applyRes = await fetch(`/api/bookings/${ref}/b2c-destination`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ mode: 'apply' }),
                      })
                      const applied = await applyRes.json()
                      if (!applied.success) throw new Error(applied.error)
                      toast.success(applied.message ?? 'Destination updated')
                      await load()
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'Destination detection failed')
                    } finally {
                      setDestBusy(false)
                    }
                  }}
                  className="flex items-center gap-1 text-[11px] font-semibold rounded-full px-2.5 py-1 border border-violet-500/30 bg-violet-500/10 text-violet-500 hover:bg-violet-500/20 disabled:opacity-50"
                >
                  {destBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                  {destBusy ? 'Detecting…' : 'Detect destination'}
                </button>
              )}
              <select
                value={(booking.operationCountry as string) ?? ''}
                onChange={async (e) => {
                  const val = e.target.value || null
                  try {
                    const res = await fetch(`/api/bookings/${ref}`, {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ operationCountry: val }),
                    })
                    const json = await res.json()
                    if (!json.success) throw new Error(json.error)
                    toast.success('Country updated')
                    await load()
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : 'Update failed')
                  }
                }}
                className={`text-xs font-semibold rounded-full px-3 py-1 border cursor-pointer appearance-none pr-6 ${
                  booking.operationCountry === 'VIETNAM'            ? 'bg-red-500/10 text-red-500 border-red-500/25' :
                  booking.operationCountry === 'SRILANKA'           ? 'bg-yellow-500/10 text-yellow-600 border-yellow-500/25' :
                  booking.operationCountry === 'SINGAPORE'          ? 'bg-blue-500/10 text-blue-500 border-blue-500/25' :
                  booking.operationCountry === 'MALAYSIA'           ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/25' :
                  booking.operationCountry === 'SINGAPORE_MALAYSIA' ? 'bg-blue-500/10 text-blue-500 border-blue-500/25' :
                  'bg-slate-100 text-slate-400 border-slate-200'
                }`}
                style={{ backgroundImage: 'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'10\' height=\'6\'%3E%3Cpath d=\'M0 0l5 6 5-6z\' fill=\'%239ca3af\'/%3E%3C/svg%3E")', backgroundRepeat: 'no-repeat', backgroundPosition: 'right 8px center' }}
              >
                <option value="">Country not set</option>
                <option value="VIETNAM">Vietnam</option>
                <option value="SRILANKA">Sri Lanka</option>
                <option value="SINGAPORE">Singapore</option>
                <option value="MALAYSIA">Malaysia</option>
                <option value="SINGAPORE_MALAYSIA">Singapore &amp; Malaysia (legacy)</option>
              </select>
            </div>
          </div>
          {/* TC identifier edit form */}
          {tcEditOpen && (
            <div className="mb-4 p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <p className="text-xs font-semibold text-slate-700 mb-1">Edit Booking Identifiers</p>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">IS Number</label>
                  <input
                    className="form-input w-full text-sm font-mono"
                    placeholder="e.g. VN19428, IS48375 , MY23139, SG22228"
                    value={tcEditForm.isNumber}
                    onChange={e => setTcEditForm(f => ({ ...f, isNumber: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">CNTL No.</label>
                  <input
                    className="form-input w-full text-sm font-mono"
                    placeholder="e.g. 463720CNTL, CNTL459773"
                    value={tcEditForm.cntlNumber}
                    onChange={e => setTcEditForm(f => ({ ...f, cntlNumber: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">Agent Ref. No.</label>
                  <input
                    className="form-input w-full text-sm font-mono"
                    placeholder="Agent booking reference"
                    value={tcEditForm.agentBookingId}
                    onChange={e => setTcEditForm(f => ({ ...f, agentBookingId: e.target.value }))}
                  />
                </div>
                {['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
                  <div>
                    <label className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold block mb-1">Tour Ref (internal)</label>
                    <input
                      className="form-input w-full text-sm font-mono"
                      value={tcEditForm.bookingRef}
                      onChange={e => setTcEditForm(f => ({ ...f, bookingRef: e.target.value }))}
                    />
                  </div>
                )}
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  onClick={saveTcIdentifiers}
                  disabled={tcEditSaving}
                  className="btn btn-sm btn-primary"
                >
                  {tcEditSaving ? 'Saving…' : 'Save'}
                </button>
                <button onClick={() => setTcEditOpen(false)} className="btn btn-sm btn-secondary">Cancel</button>
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-4">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Tour Ref</p>
              <p className="text-sm font-mono font-semibold text-slate-900">{booking.bookingRef as string}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">IS Number</p>
              {booking.isNumber
                ? <p className="text-sm font-mono font-semibold text-brand-600">{booking.isNumber as string}</p>
                : <p className="text-sm text-slate-300 italic text-xs">Not set — click <Edit2 className="inline w-3 h-3" /> to add</p>}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">CNTL No.</p>
              {(booking as any).cntlNumber
                ? <p className="text-sm font-mono font-semibold text-violet-600">{(booking as any).cntlNumber}</p>
                : <p className="text-sm text-slate-300">—</p>}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Agent Ref. No.</p>
              {booking.agentBookingId
                ? <p className="text-sm font-mono text-slate-700">{booking.agentBookingId as string}</p>
                : <p className="text-sm text-slate-300">—</p>}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Agent ID</p>
              {asExtras?.agentId
                ? <p className="text-sm font-mono text-slate-700 break-all">{asExtras.agentId}</p>
                : <p className="text-sm text-slate-300">—</p>}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Sales Person</p>
              {asExtras?.salesPerson
                ? <p className="text-sm text-slate-700">{asExtras.salesPerson}</p>
                : <p className="text-sm text-slate-300">—</p>}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5 flex items-center gap-1">
                <UserCheck className="w-3 h-3 text-slate-400" /> Agent / Tour Operator
              </p>
              {booking.agent
                ? <p className="text-sm font-semibold text-slate-800">{booking.agent as string}</p>
                : <p className="text-sm text-slate-300">—</p>}
              <B2cQuoteAgentName state={quoteAgent} />
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Destination</p>
              {tourDestination
                ? <p className="text-sm text-slate-700">{tourDestination}</p>
                : <p className="text-sm text-slate-300">—</p>}
            </div>
            {booking.dealName && (
              <div className="col-span-2">
                <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Deal Name</p>
                <p className="text-sm font-medium text-slate-800">{booking.dealName as string}</p>
              </div>
            )}
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Travel Date</p>
              <p className="text-sm text-slate-700">
                {formatDate(booking.arrivalDate as string)} → {formatDate(booking.departureDate as string)}
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">File Handler</p>
              <div className="flex items-center gap-2 flex-wrap">
                {booking.fileHandler
                  ? <p className="text-sm text-slate-700">{booking.fileHandler as string}</p>
                  : <p className="text-sm text-slate-300">—</p>}
                {isPlaceholderFileHandler(booking.fileHandler as string | null) && (
                  <button
                    onClick={resolveFileHandler}
                    disabled={resolvingHandler}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 disabled:opacity-60 px-2 py-0.5 rounded-md transition-colors"
                    title="Look up the real file handler for this IS number in the quote system"
                  >
                    {resolvingHandler
                      ? <><Loader2 className="w-3 h-3 animate-spin" /> Finding…</>
                      : <><UserCheck className="w-3 h-3" /> Find real handler</>}
                  </button>
                )}
              </div>
              {(booking as any)?.isB2c && (
                <B2cFileHandlerHint bookingRef={ref} fileHandler={(booking.fileHandler as string | null) ?? null} onChange={load} />
              )}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Booking Confirmed By</p>
              {bookingConfirmedBy
                ? <p className="text-sm text-slate-700">{bookingConfirmedBy}</p>
                : <p className="text-sm text-slate-300">—</p>}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Operation Ready By</p>
              {operationReadyBy
                ? <p className="text-sm text-slate-700">{operationReadyBy}</p>
                : <p className="text-sm text-slate-300">—</p>}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Guest Contact Number</p>
              {guestContactNumber
                ? <a href={`tel:${guestContactNumber}`} className="text-sm font-mono text-brand-600 hover:underline">{guestContactNumber}</a>
                : <p className="text-sm text-slate-300">—</p>}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">PNL</p>
              {hasPnlData
                ? <p className="text-sm font-semibold text-green-600">Available</p>
                : <p className="text-sm font-semibold text-slate-400">Not available</p>}
            </div>
            <div className="col-span-2 md:col-span-3">
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">Chauffeur / Tour Guide Contact</p>
              {hoWaives('drivers')
                ? <p className="text-sm text-amber-700">No transport on this booking — {opsOnlyLabel}</p>
                : allocatedDrivers.length > 0
                ? <p className="text-sm text-slate-700">{allocatedDrivers.join(', ')}</p>
                : booking.chauffeurContact
                  ? <p className="text-sm text-slate-700 whitespace-pre-line">{booking.chauffeurContact as string}</p>
                  : <p className="text-sm text-slate-300">—</p>}
            </div>
          </div>

          {/* Vehicle & Driver — quoted/sold vehicle (AppleSystem code or B2C store) + assigned drivers */}
          <BookingVehicleCard bookingRef={ref} hotelOnly={hoWaives('drivers')} />

          {/* Customer Origin — where the traveller came from (flights + AI) */}
          <div className="mt-4 rounded-xl border border-indigo-200 bg-gradient-to-r from-indigo-50 via-sky-50 to-white overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-3">
              <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-indigo-500/10 border border-indigo-200 flex items-center justify-center overflow-hidden">
                {origin?.iso2
                  ? <FlagByCode code={origin.iso2} className="w-7 h-5 rounded-sm shadow-sm" title={origin.country} />
                  : <PlaneLanding className="w-5 h-5 text-indigo-500" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[10px] uppercase tracking-wider text-indigo-400 font-semibold flex items-center gap-1">
                  <Globe className="w-3 h-3" /> Customer Came From
                </p>
                {origin ? (
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5">
                    <span className="text-base font-bold text-slate-900">{origin.country}</span>
                    {origin.city && <span className="text-xs text-slate-500">via {origin.city}</span>}
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${
                      origin.confidence === 'high'   ? 'bg-emerald-50 text-emerald-600 border-emerald-200' :
                      origin.confidence === 'medium' ? 'bg-amber-50 text-amber-600 border-amber-200' :
                                                       'bg-slate-50 text-slate-500 border-slate-200'
                    }`}>{origin.confidence} confidence</span>
                  </div>
                ) : (
                  <p className="text-sm text-slate-400 italic">Not yet identified — detect from flight routing &amp; booking signals</p>
                )}
                {origin?.reasoning && <p className="text-[11px] text-slate-500 mt-0.5 truncate" title={origin.reasoning}>{origin.reasoning}</p>}
              </div>
              <button
                onClick={() => detectOrigin(false)}
                disabled={originLoading}
                className="flex-shrink-0 flex items-center gap-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 px-3 py-2 rounded-lg transition-colors"
                title="Use AI to identify the customer's country of origin from flight details"
              >
                {originLoading
                  ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Detecting…</>
                  : <><Sparkles className="w-3.5 h-3.5" /> {origin ? 'Re-detect' : 'Detect Origin'}</>}
              </button>
            </div>
          </div>
        </Card>
        </section>

        {/* Customer Feedback — manual rating/comment saved by the TE team */}
        {customerFeedback && !isVnGroundLimited && (
          <section data-nav="Customer Feedback" data-nav-icon="star">
          <Card>
            <CardHeader
              action={
                (['MSG_SENT_CUSTOMER', 'FEEDBACK_DONE', 'QC2_PASS', 'COMPLETED'] as string[]).includes(status) && (
                  <button
                    onClick={openFeedbackModal}
                    className="text-xs font-semibold text-brand-600 hover:underline"
                  >
                    Edit feedback
                  </button>
                )
              }
            >
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <span className="text-yellow-400">★</span> Customer Feedback
                <span className="text-xs text-slate-400 font-normal">— recorded manually</span>
              </h3>
            </CardHeader>
            <CardBody className="space-y-3">
              <div className="flex items-center gap-2">
                {customerFeedback.rating ? (
                  <>
                    <span className="text-lg tracking-wide">
                      {[1, 2, 3, 4, 5].map(star => (
                        <span key={star} className={star <= customerFeedback.rating ? 'text-yellow-400' : 'text-slate-200'}>★</span>
                      ))}
                    </span>
                    <span className="text-sm font-semibold text-slate-700">{customerFeedback.rating} / 5</span>
                  </>
                ) : (
                  <span className="text-sm text-slate-400 italic">No rating given</span>
                )}
              </div>

              {customerFeedback.comment ? (
                <p className="text-sm text-slate-700 whitespace-pre-wrap bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  {customerFeedback.comment}
                </p>
              ) : (
                <p className="text-sm text-slate-400 italic">No comment recorded</p>
              )}

              <p className="text-[11px] text-slate-400">
                Saved by {customerFeedback.savedBy?.name ?? 'TE team'} · {formatDateTime(customerFeedback.updatedAt as string)}
              </p>
            </CardBody>
          </Card>
          </section>
        )}

        {/* Journey — the movement chart drawn as a route.
            It sits directly above Quality Control because that is the order the
            two are read in: see where the file actually goes and how the guests
            move between those places, then judge whether the operation behind it
            is sound. Deliberately sourced from the agenda, not the itinerary —
            the agenda holds the real pickup and drop-off points, the booked
            service type, and the hotel of each night. */}
        <section data-nav="Journey Map" data-nav-icon="itinerary">
          {/* Slim strip while loading / when there is no route; full size
              only once there is a map to show. Follows the page theme. */}
          <JourneyMap bookingRef={ref} source="agenda" compactUntilReady theme={theme} />
        </section>

        {/* QC Panel — visible to operations/TE/admin. QC audits an operation a
            Hotel Only file does not have, so the panel goes with it. */}
        {!hoWaives('qc') && ['GT_USER', 'GT_VN_USER', 'TE_USER', 'BT_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
          <section data-nav="Quality Control" data-nav-icon="checklist">
          <BookingQCPanel
            booking={booking}
            onAutoSend={handleQCAutoSend}
            autoSending={qcAutoSending}
            daysUntilTrip={daysUntil}
          />
          </section>
        )}

        {/* Guest reconfirmation — the D-10 deadline and, when it is missed, the
            reason. Deliberately sits above the AI call panel: the call is one of
            the two ways the deadline is met, so the standing is read first and
            the mechanics second. Shown on Hotel Only files too, where it says in
            one line why the deadline does not apply. */}
        {/* These four (with Pre-checking below) start minimised to one bold
            header each — open/closed is remembered per user. The panels stay
            mounted while folded, so they load and behave exactly as before. */}
        {['GT_USER', 'GT_VN_USER', 'GT_TE_USER', 'TE_USER', 'BT_USER', 'AC_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
          <FoldPanel
            id="reconfirmation"
            userId={userId}
            title="Guest Reconfirmation"
            subtitle="The D-10 reconfirmation deadline, and the reason on file when it is missed"
            icon={ClipboardCheck}
            tone="sky"
            chips={['D-10 deadline']}
            navLabel="Reconfirmation"
            navIcon="phone"
          >
            <ReconfirmDelayPanel
              bookingRef={ref}
              canEdit={['BT_USER', 'GT_USER', 'GT_TE_USER', 'TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)}
            />
          </FoldPanel>
        )}

        {/* AI Voice Calls — Traveller Experience panel */}
        {['TE_USER', 'GT_TE_USER', 'BT_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
          <FoldPanel
            id="ai-voice-calls"
            userId={userId}
            title="AI Voice Calls — Setup & Control"
            subtitle="Plan, place, pin or skip the automated guest calls for this trip"
            icon={PhoneCall}
            tone="violet"
            chips={['Reconfirmation', 'On-tour', 'Post-tour']}
            navLabel="AI Voice Calls"
            navIcon="phone"
          >
            <TravellerExperiencePanel
              bookingRef={ref}
              booking={booking}
            />
          </FoldPanel>
        )}

        {/* AI Call Transcripts — DB-backed reconfirmation / on-tour / post-tour */}
        {['TE_USER', 'GT_TE_USER', 'BT_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
          <FoldPanel
            id="call-transcripts"
            userId={userId}
            title="AI Call Transcripts"
            subtitle="What the guest said on every AI call: requests, issues and highlights"
            icon={AudioLines}
            tone="emerald"
            chips={['Transcripts', 'Sentiment']}
            navLabel="Call Transcripts"
            navIcon="transcript"
          >
            <BookingCallTranscripts bookingRef={ref} />
          </FoldPanel>
        )}

        {/* Customer WhatsApp — manual daily briefings + feedback form */}
        {['TE_USER', 'GT_USER', 'GT_VN_USER', 'GT_TE_USER', 'BT_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
          <section data-nav="Customer WhatsApp" data-nav-icon="whatsapp">
          <CustomerWhatsappPanel bookingRef={ref} />
          </section>
        )}



        {!isVnGroundLimited && changeRequests.filter(cr => (cr as Record<string, unknown>).status === 'OPEN').length > 0 && (
          <div className="flex items-start gap-3 px-5 py-4 bg-orange-50 border border-orange-200 rounded-xl">
            <AlertCircle className="w-5 h-5 text-orange-500 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-orange-800">Open Change Requests</p>
              {changeRequests.filter(cr => (cr as Record<string, unknown>).status === 'OPEN').map((cr) => (
                <p key={cr.id as string} className="text-xs text-orange-700 mt-1">
                  • {(cr as Record<string, unknown>).notes as string}
                </p>
              ))}
            </div>
          </div>
        )}

        {/* Three-column detail grid */}
        <div data-nav="Passengers · Flights · Hotels" data-nav-icon="plane" className="grid grid-cols-1 lg:grid-cols-3 gap-5">

          {/* Passengers + Meal Preferences */}
          <Card>
            <CardHeader
              wrapAction
              action={
                canEditPassengers ? (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      onClick={() => setAiPassengerOpen(true)}
                      className="flex items-center gap-1.5 text-xs font-semibold text-violet-700 bg-violet-50 hover:bg-violet-100 px-3 py-1.5 rounded-lg transition-colors border border-violet-200"
                    >
                      <Wand2 className="w-3 h-3" /> AI Auto-fill
                    </button>
                    <button
                      onClick={openEditPassengers}
                      className="flex items-center gap-1.5 text-xs font-semibold text-brand-700 bg-brand-50 hover:bg-brand-100 px-3 py-1.5 rounded-lg transition-colors border border-brand-200"
                    >
                      <Users className="w-3 h-3" /> Edit Passengers
                    </button>
                    {mealPrefsDirty && (
                      <button
                        onClick={saveMealPreferences}
                        disabled={savingMealPrefs}
                        className="flex items-center gap-1.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-60 px-3 py-1.5 rounded-lg transition-colors"
                      >
                        {savingMealPrefs
                          ? <><Loader2 className="w-3 h-3 animate-spin" /> Saving…</>
                          : <><Save className="w-3 h-3" /> Save Meal Prefs</>}
                      </button>
                    )}
                    <SectionLockButton section="passengers" guard={guard} />
                  </div>
                ) : undefined
              }
            >
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-400" /> Passengers
                <SectionLogsButton bookingRef={ref} section="passengers" />
                <SpecialCountChip count={passengerNotes.count} />
              </h3>
            </CardHeader>
            <CardBody className="p-0">
              <LockedStrip section="passengers" guard={guard} />
              {(() => {
                const MEAL_OPTIONS = [
                  { label: 'Non-Veg',      value: 'Non-Vegetarian', colour: 'bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-100',   active: 'bg-orange-500 text-white border-orange-500' },
                  { label: 'Vegetarian',   value: 'Vegetarian',     colour: 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100',       active: 'bg-green-600 text-white border-green-600' },
                  { label: 'Vegan',        value: 'Vegan',          colour: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100', active: 'bg-emerald-600 text-white border-emerald-600' },
                  { label: 'Halal',        value: 'Halal',          colour: 'bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100',           active: 'bg-teal-600 text-white border-teal-600' },
                  { label: 'Jain',         value: 'Jain',           colour: 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100',       active: 'bg-amber-500 text-white border-amber-500' },
                  { label: 'Gluten-Free',  value: 'Gluten-Free',    colour: 'bg-yellow-50 text-yellow-700 border-yellow-200 hover:bg-yellow-100',   active: 'bg-yellow-500 text-white border-yellow-500' },
                  { label: 'No Pork',      value: 'No Pork',        colour: 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100',               active: 'bg-red-500 text-white border-red-500' },
                  { label: 'No Beef',      value: 'No Beef',        colour: 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100',           active: 'bg-rose-500 text-white border-rose-500' },
                  { label: 'Seafood-Free', value: 'Seafood-Free',   colour: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100',           active: 'bg-blue-500 text-white border-blue-500' },
                  { label: 'Diabetic',     value: 'Diabetic',       colour: 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100',   active: 'bg-purple-500 text-white border-purple-500' },
                ]

                function togglePref(passengerId: string, value: string) {
                  const current = (mealPrefs[passengerId] ?? '').split(',').map(s => s.trim()).filter(Boolean)
                  const next = (current.includes(value)
                    ? current.filter(v => v !== value)
                    : [...current, value]).join(', ')
                  setMealPrefs(prev => ({ ...prev, [passengerId]: next }))
                  setMealPrefsDirty(true)
                  queueMealPrefSave(passengerId, next)
                }

                return passengers.map((p) => {
                  const pid = p.id as string
                  const pref = mealPrefs[pid] ?? ''
                  const selected = pref.split(',').map(s => s.trim()).filter(Boolean)
                  const isOpen = expandedMeal.has(pid)
                  const specialNote = passengerNotes.noteFor(p.name as string)

                  function toggleOpen() {
                    setExpandedMeal(prev => {
                      const next = new Set(prev)
                      next.has(pid) ? next.delete(pid) : next.add(pid)
                      return next
                    })
                  }

                  return (
                    <div key={pid} className="border-b border-slate-100 last:border-0">
                      {/* Passenger name row */}
                      <div className="flex items-center gap-3 px-4 py-3">
                        <div className={`w-8 h-8 rounded-full bg-brand-100 flex items-center justify-center text-brand-700 text-xs font-bold flex-shrink-0 ${specialNote ? 'ring-2 ring-offset-1 ring-amber-400' : ''}`}>
                          {(p.name as string).slice(0, 1)}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-slate-900">
                            {p.name as string}
                            {p.isLead && <span className="ml-2 text-[10px] bg-brand-100 text-brand-700 px-1.5 py-0.5 rounded-full">Lead</span>}
                            {specialNote && <SpecialChip />}
                          </p>
                          <p className="text-xs text-slate-500">{p.type as string}{p.age ? ` · Age ${p.age}` : ''}</p>
                        </div>
                        {/* Meal toggle — shows selected chips inline when collapsed, chevron to expand */}
                        <button
                          type="button"
                          onClick={toggleOpen}
                          className="flex items-center gap-1.5 text-[11px] text-slate-500 hover:text-slate-700 transition-colors flex-shrink-0"
                        >
                          {selected.length > 0 && !isOpen && (
                            <div className="flex flex-wrap gap-1 max-w-[120px]">
                              {selected.slice(0, 2).map(v => {
                                const opt = MEAL_OPTIONS.find(o => o.value === v)
                                return (
                                  <span key={v} className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${opt ? opt.active : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                                    {v}
                                  </span>
                                )
                              })}
                              {selected.length > 2 && <span className="text-[10px] text-slate-400">+{selected.length - 2}</span>}
                            </div>
                          )}
                          {!selected.length && !isOpen && (
                            <span className="text-[11px] text-slate-300 font-medium">🍽 Set meal</span>
                          )}
                          {isOpen
                            ? <ChevronRight className="w-3.5 h-3.5 rotate-90 text-slate-400" />
                            : <ChevronRight className="w-3.5 h-3.5 text-slate-300" />}
                        </button>
                      </div>

                      {/* Special note — always visible when set, so nobody misses it */}
                      {specialNote && (
                        <div className="px-4 pb-3 ml-11">
                          <SpecialNoteBlock
                            note={specialNote}
                            canEdit={canEditPassengers}
                            onSave={text => passengerNotes.save(pid, p.name as string, text)}
                          />
                        </div>
                      )}

                      {/* Expandable meal preference chips */}
                      {isOpen && (
                        <div className="px-4 pb-3 ml-11">
                          <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-2 flex items-center gap-2">
                            🍽 Meal Preferences
                            {mealSaveState[pid] === 'saving' && <span className="normal-case tracking-normal font-medium text-slate-400 flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Saving…</span>}
                            {mealSaveState[pid] === 'saved' && <span className="normal-case tracking-normal font-medium text-emerald-600">✓ Saved · shows on agenda</span>}
                            {mealSaveState[pid] === 'error' && <span className="normal-case tracking-normal font-medium text-rose-600">Not saved — use Save Meal Prefs</span>}
                          </p>
                          {canEditPassengers ? (
                            <div className="flex flex-wrap gap-1.5">
                              {MEAL_OPTIONS.map(opt => {
                                const isOn = selected.includes(opt.value)
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => togglePref(pid, opt.value)}
                                    className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border transition-all ${isOn ? opt.active : opt.colour}`}
                                  >
                                    {isOn && <span className="mr-0.5">✓</span>}{opt.label}
                                  </button>
                                )
                              })}
                            </div>
                          ) : selected.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {selected.map(v => {
                                const opt = MEAL_OPTIONS.find(o => o.value === v)
                                return (
                                  <span key={v} className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border ${opt ? opt.active : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                                    {v}
                                  </span>
                                )
                              })}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-300 italic">Not specified</span>
                          )}
                          {!specialNote && canEditPassengers && (
                            <div className="mt-3">
                              <SpecialNoteBlock
                                note={null}
                                canEdit
                                onSave={text => passengerNotes.save(pid, p.name as string, text)}
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              })()}
            </CardBody>
          </Card>

          {/* Flights — waived on a Hotel Only file. The card stays (the grid is
              three columns wide) but collapses to the reason; anything the TC
              did extract is kept behind a disclosure rather than thrown away. */}
          {hoWaives('flights') ? (
            <Card>
              <CardHeader>
                <h3 className="text-sm font-semibold text-slate-400 flex items-center gap-2">
                  <Plane className="w-4 h-4 text-slate-300" /> Flights
                  <SectionLogsButton bookingRef={ref} section="flights" />
                </h3>
              </CardHeader>
              <CardBody>
                {activityOnly ? (
                  <div className="rounded-xl border border-dashed border-violet-200 bg-violet-50/50 px-3 py-3">
                    <p className="text-xs font-semibold text-violet-800">Not required — Activity Only</p>
                    <p className="text-[11px] text-violet-700/80 mt-0.5">The guest arranges their own travel.</p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-amber-200 bg-amber-50/50 px-3 py-3">
                    <p className="text-xs font-semibold text-amber-800">Not required — Hotel Only</p>
                    <p className="text-[11px] text-amber-700/80 mt-0.5">The guest arranges their own travel.</p>
                  </div>
                )}
                {flights.length > 0 && (
                  <details className="mt-3">
                    <summary className="text-[11px] text-slate-400 cursor-pointer hover:text-slate-600">
                      {flights.length} flight{flights.length === 1 ? '' : 's'} still on file — show
                    </summary>
                    <div className="mt-2 space-y-1.5">
                      {flights.map(f => (
                        <p key={f.id as string} className="text-[11px] text-slate-500 font-mono">
                          {f.flightNo as string} · {f.fromApt as string} → {f.toApt as string} · {formatDate(f.date as string)}
                        </p>
                      ))}
                    </div>
                  </details>
                )}
              </CardBody>
            </Card>
          ) : (
          <Card>
            <CardHeader
              wrapAction
              action={canEditFlights ? (
                <div className="flex flex-wrap items-center justify-end gap-3">
                  <button
                    onClick={() => setAiFlightOpen(true)}
                    disabled={flightScanLoading}
                    className="text-xs text-violet-600 hover:text-violet-700 flex items-center gap-1 disabled:opacity-50"
                  >
                    {flightScanLoading
                      ? <><span className="w-3 h-3 border border-violet-400 border-t-transparent rounded-full animate-spin inline-block" /> Scanning…</>
                      : <><Wand2 className="w-3 h-3" /> AI Auto-fill</>}
                  </button>
                  <button onClick={openEditFlight} className="text-xs text-brand-600 hover:text-brand-700 flex items-center gap-1">
                    <Edit2 className="w-3 h-3" /> Edit
                  </button>
                  <FlightRestoreButton guard={guard} onClick={() => setFlightRestoreOpen(true)} />
                  <SectionLockButton section="flights" guard={guard} />
                </div>
              ) : undefined}
            >
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Plane className="w-4 h-4 text-slate-400" /> Flights
                <SectionLogsButton bookingRef={ref} section="flights" />
              </h3>
            </CardHeader>
            <CardBody className="p-0">
              <LockedStrip section="flights" guard={guard} />
              {flights.length === 0 && (
                <p className="px-4 py-3 text-xs text-slate-400">No flights recorded</p>
              )}
              {flights.map((f) => (
                <div key={f.id as string} className="px-4 py-3 border-b border-slate-100 last:border-0">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold text-slate-900 font-mono">{f.flightNo as string}</span>
                      <FlightOriginTag flightId={f.id as string} guard={guard} />
                    </span>
                    <span className="text-xs text-slate-400">{formatDate(f.date as string)}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-xs text-slate-500">
                    <span className="font-medium">{f.fromApt as string}</span>
                    <span>{f.depTime as string}</span>
                    <ChevronRight className="w-3 h-3" />
                    <span className="font-medium">{f.toApt as string}</span>
                    <span>{f.arrTime as string}</span>
                  </div>
                  {f.airline && <p className="text-xs text-slate-400 mt-0.5">{f.airline as string}</p>}
                  {f.notes && <p className="text-xs text-amber-600 mt-0.5">{f.notes as string}</p>}
                </div>
              ))}
            </CardBody>
          </Card>
          )}

          {/* Hotels — waived on a Flight Only file. Collapses to the reason, with
              anything the TC did extract kept behind a disclosure. */}
          {hoWaives('accommodation') ? (
            <Card>
              <CardHeader>
                <h3 className="text-sm font-semibold text-slate-400 flex items-center gap-2">
                  <Hotel className="w-4 h-4 text-slate-300" /> Accommodation
                  <SectionLogsButton bookingRef={ref} section="accommodation" />
                </h3>
              </CardHeader>
              <CardBody>
                {activityOnly ? (
                  <div className="rounded-xl border border-dashed border-violet-200 bg-violet-50/50 px-3 py-3">
                    <p className="text-xs font-semibold text-violet-800">Not required — Activity Only</p>
                    <p className="text-[11px] text-violet-700/80 mt-0.5">The guest arranges their own accommodation.</p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-sky-200 bg-sky-50/50 px-3 py-3">
                    <p className="text-xs font-semibold text-sky-800">Not required — Flight Only</p>
                    <p className="text-[11px] text-sky-700/80 mt-0.5">The guest arranges their own accommodation.</p>
                  </div>
                )}
                {accommodations.length > 0 && (
                  <details className="mt-3">
                    <summary className="text-[11px] text-slate-400 cursor-pointer hover:text-slate-600">
                      {accommodations.length} stay{accommodations.length === 1 ? '' : 's'} still on file — show
                    </summary>
                    <div className="mt-2 space-y-1.5">
                      {accommodations.map(a => (
                        <p key={a.id as string} className="text-[11px] text-slate-500">
                          {a.hotel as string}{a.checkIn ? ` · ${formatDate(a.checkIn as string)}` : ''}
                        </p>
                      ))}
                    </div>
                  </details>
                )}
              </CardBody>
            </Card>
          ) : (
          <Card>
            <CardHeader
              wrapAction
              action={canEditBooking ? (
                <div className="flex flex-wrap items-center justify-end gap-3">
                  <button onClick={() => setAiAccomOpen(true)} className="text-xs text-violet-600 hover:text-violet-700 flex items-center gap-1">
                    <Wand2 className="w-3 h-3" /> AI Auto-fill
                  </button>
                  <button onClick={() => {
                    const edits: Record<string, unknown> = {}
                    // Seeded from the same helper that renders the badge, so the
                    // toggle opens showing what the operator was just looking at.
                    accommodations.forEach((a) => { edits[a.id] = { hotel: a.hotel, roomType: a.roomType ?? '', address: a.address ?? '', contact: a.contact ?? '', mealType: a.mealType ?? '', ownArrangement: isOwnArrangement(a) } })
                    setAccomEdits(edits)
                    setDeletedAccomIds([])
                    setNewAccoms([])
                    setEditAccomModal(true)
                  }} className="text-xs text-brand-600 hover:text-brand-700 flex items-center gap-1">
                    <Edit2 className="w-3 h-3" /> Edit
                  </button>
                  <SectionLockButton section="accommodations" guard={guard} />
                </div>
              ) : undefined}
            >
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Hotel className="w-4 h-4 text-slate-400" /> Accommodation
                <SectionLogsButton bookingRef={ref} section="accommodation" />
              </h3>
            </CardHeader>
            <CardBody className="p-0">
              <LockedStrip section="accommodations" guard={guard} />
              {accommodations.map((a) => {
                const own = isOwnArrangement(a)
                return (
                <div key={a.id as string} className="px-4 py-3 border-b border-slate-100 last:border-0">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900">{(a.hotel as string) || <span className="text-slate-400 italic">Hotel not specified</span>}</p>
                    <span className={`flex-shrink-0 inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      own ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`} title={own ? 'Accommodation arranged by the guest / agent' : 'Accommodation arranged by Apple Holidays'}>
                      {own ? <><Shield className="w-2.5 h-2.5" /> Own Arrangement</> : <><Hotel className="w-2.5 h-2.5" /> Company Arranged</>}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">{a.city as string} · {a.nights as number} nights</p>
                  {a.roomType && <p className="text-xs text-brand-600 font-medium">{a.roomType as string}</p>}
                  {(a.mealType as string)?.trim() && <p className="text-xs text-amber-700 font-medium">🍽 {a.mealType as string}</p>}
                  <p className="text-xs text-slate-400">{formatDate(a.checkIn as string)} → {formatDate(a.checkOut as string)}</p>
                  {a.contact && <p className="text-xs text-slate-400 flex items-center gap-1 mt-0.5"><Phone className="w-3 h-3" />{a.contact as string}</p>}
                  {/* The address is what a guest hands to a taxi driver, so it is
                      shown on the card rather than hidden behind the edit modal,
                      and links straight out to Maps. */}
                  {(a.address as string)?.trim() && (
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${a.hotel ?? ''} ${a.address}`.trim())}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-slate-500 hover:text-brand-600 flex items-start gap-1 mt-0.5 group"
                      title="Open in Google Maps"
                    >
                      <MapPin className="w-3 h-3 mt-0.5 flex-shrink-0 text-slate-400 group-hover:text-brand-600" />
                      <span className="break-words underline decoration-dotted underline-offset-2">{a.address as string}</span>
                    </a>
                  )}
                </div>
                )
              })}
            </CardBody>
          </Card>
          )}
        </div>

        {/* Pre-checking — D-10 hotel reconfirmation for every stay above.
            Never waived: on a Hotel Only file it is the whole operation, so it
            is called out as such rather than left to look like one panel among
            many that happened to survive. */}
        {/* The Vietnam ground desk is deliberately held back from pre-checking:
            its access request asks for it to wait until the hotel pre-checking
            development is finished. Remove `!isVnGroundLimited` to hand it over.
            A Flight Only file has no stays and no drivers, so the panel goes. */}
        {!isVnGroundLimited && !opsWaives(booking as { hotelOnly?: boolean | null; flightOnly?: boolean | null }, 'accommodation') && (
          <FoldPanel
            id="precheck"
            userId={userId}
            title="Pre-checking"
            subtitle={hotelOnly
              ? 'The only reconfirmation this Hotel Only booking needs: every stay at D-10'
              : 'D-10 hotel reconfirmation for every stay, plus driver checks'}
            icon={Hotel}
            tone="amber"
            chips={hotelOnly ? ['D-10', 'Hotel Only'] : ['D-10', 'Hotels', 'Drivers']}
            navLabel="Pre-checking"
            navIcon="precheck"
          >
          <div className="space-y-3">
            {hotelOnly && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-2.5 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-600 flex-shrink-0" />
                <p className="text-xs text-amber-900">
                  <span className="font-semibold">This is the only reconfirmation this booking needs.</span>{' '}
                  Every stay below must still be reconfirmed with the property at D-10.
                </p>
              </div>
            )}
            <PrecheckPanel bookingRef={ref} />
          </div>
          </FoldPanel>
        )}

        {/* Contact Information — Agent & Tourist */}
        {canViewClientDetails && (
          <div data-nav="Contact Information" data-nav-icon="contact" className="space-y-3">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">

              {/* Agent Contact */}
              <Card>
                <CardHeader>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Phone className="w-4 h-4 text-slate-400" /> Agent Contact
                    {booking.agent && <span className="text-xs text-slate-400 font-normal">— {booking.agent as string}</span>}
                  </h3>
                </CardHeader>
                <CardBody className="py-3 px-4">
                  <B2cQuoteAgentCard
                    state={quoteAgent}
                    onUse={canEditContacts
                      ? v => setContactForm(f => ({
                          ...f,
                          agentEmail: f.agentEmail.trim() || (v.email ?? ''),
                          agentPhone: f.agentPhone.trim() || (v.phone ?? ''),
                        }))
                      : undefined}
                  />
                  {canEditContacts ? (
                    <div className="space-y-3">
                      <div>
                        <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                          <Mail className="w-3.5 h-3.5" /> Email
                        </label>
                        <input className="form-input" type="email" placeholder="agent@example.com"
                          value={contactForm.agentEmail}
                          onChange={e => setContactForm(f => ({ ...f, agentEmail: e.target.value }))} />
                      </div>
                      <div>
                        <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                          <Phone className="w-3.5 h-3.5" /> Phone
                        </label>
                        <IntlPhoneInput kind="phone" hint={agentPhoneHint}
                          value={contactForm.agentPhone}
                          onChange={phone => setContactForm(f => {
                            // WhatsApp follows the phone while it is empty or still mirroring it
                            const follows = !f.agentWhatsapp || f.agentWhatsapp.replace(/\D/g, '') === f.agentPhone.replace(/\D/g, '')
                            return { ...f, agentPhone: phone, agentWhatsapp: follows ? phone : f.agentWhatsapp }
                          })} />
                      </div>
                      <div>
                        <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                          <MessageCircle className="w-3.5 h-3.5 text-green-500" /> WhatsApp
                          <SameAsPhoneChip phone={contactForm.agentPhone} whatsapp={contactForm.agentWhatsapp} hint={agentPhoneHint}
                            onUse={v => setContactForm(f => ({ ...f, agentWhatsapp: v }))} />
                        </label>
                        <IntlPhoneInput kind="whatsapp" hint={agentPhoneHint}
                          value={contactForm.agentWhatsapp}
                          onChange={v => setContactForm(f => ({ ...f, agentWhatsapp: v }))} />
                      </div>
                      <div>
                        <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                          <MapPin className="w-3.5 h-3.5" /> Office Address
                        </label>
                        <textarea className="form-textarea resize-none text-sm" rows={2} placeholder="Agent office address"
                          value={contactForm.agentAddress}
                          onChange={e => setContactForm(f => ({ ...f, agentAddress: e.target.value }))} />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {booking.agentEmail && (
                        <div className="flex items-center gap-3">
                          <Mail className="w-4 h-4 text-slate-300 flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs text-slate-400">Email</p>
                            <a href={`mailto:${booking.agentEmail as string}`} className="text-sm text-brand-600 hover:underline truncate block">{booking.agentEmail as string}</a>
                          </div>
                          <button onClick={() => { navigator.clipboard.writeText(booking.agentEmail as string); toast.success('Email copied') }} className="text-slate-300 hover:text-slate-500 flex-shrink-0"><Copy className="w-3.5 h-3.5" /></button>
                        </div>
                      )}
                      {booking.agentPhone && (
                        <div className="flex items-center gap-3">
                          <Phone className="w-4 h-4 text-slate-300 flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs text-slate-400">Phone</p>
                            <a href={`tel:${booking.agentPhone as string}`} className="text-sm text-slate-700 hover:underline">{booking.agentPhone as string}</a>
                          </div>
                          <button onClick={() => { navigator.clipboard.writeText(booking.agentPhone as string); toast.success('Phone copied') }} className="text-slate-300 hover:text-slate-500 flex-shrink-0"><Copy className="w-3.5 h-3.5" /></button>
                        </div>
                      )}
                      {booking.agentWhatsapp && (
                        <div className="flex items-center gap-3">
                          <MessageCircle className="w-4 h-4 text-green-400 flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs text-slate-400">WhatsApp</p>
                            <span className="text-sm text-slate-700">{booking.agentWhatsapp as string}</span>
                          </div>
                          <button onClick={() => { navigator.clipboard.writeText(booking.agentWhatsapp as string); toast.success('WhatsApp number copied') }} className="text-slate-300 hover:text-slate-500 flex-shrink-0"><Copy className="w-3.5 h-3.5" /></button>
                        </div>
                      )}
                      {booking.agentAddress && (
                        <div className="flex items-start gap-3">
                          <MapPin className="w-4 h-4 text-slate-300 flex-shrink-0 mt-0.5" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs text-slate-400">Office Address</p>
                            <p className="text-sm text-slate-700 whitespace-pre-line leading-snug">{booking.agentAddress as string}</p>
                          </div>
                          <button onClick={() => { navigator.clipboard.writeText(booking.agentAddress as string); toast.success('Address copied') }} className="text-slate-300 hover:text-slate-500 flex-shrink-0"><Copy className="w-3.5 h-3.5" /></button>
                        </div>
                      )}
                      {!booking.agentEmail && !booking.agentPhone && !booking.agentWhatsapp && !booking.agentAddress && (
                        <p className="text-xs text-slate-400 italic">No agent contact info</p>
                      )}
                    </div>
                  )}

                  {/* Who gets the guest automations: guest, agent or both (messages) / guest or agent (AI calls) */}
                  <AgentRouteCard
                    bookingRef={ref}
                    agentWhatsapp={canEditContacts ? contactForm.agentWhatsapp : String(booking.agentWhatsapp ?? '')}
                    agentPhone={canEditContacts ? contactForm.agentPhone : String(booking.agentPhone ?? '')}
                    savedAgentWhatsapp={(booking.agentWhatsapp as string | null) ?? null}
                    savedAgentPhone={(booking.agentPhone as string | null) ?? null}
                    hint={agentPhoneHint}
                    arrivalDate={booking.arrivalDate as string}
                    departureDate={booking.departureDate as string}
                    canEdit={canEditContacts}
                    reloadKey={contactReachKey}
                    onChanged={() => setContactReachKey(k => k + 1)}
                    onOpenAiCalls={async () => { await loadTestMode(); setAiCallsModal(true) }}
                  />
                </CardBody>
              </Card>

              {/* Guest / Tourist Contact */}
              <Card>
                <CardHeader>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Phone className="w-4 h-4 text-brand-400" /> Guest / Tourist Contact
                    <SectionLogsButton bookingRef={ref} section="contact" />
                    {booking.contactCountry && <span className="text-xs text-slate-400 font-normal">— {booking.contactCountry as string}</span>}
                  </h3>
                </CardHeader>
                <CardBody className="py-3 px-4">
                  {canEditContacts ? (
                    <div className="space-y-3">
                      <div>
                        <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                          <Mail className="w-3.5 h-3.5" /> Email
                        </label>
                        <input className="form-input" type="email" placeholder="customer@example.com"
                          value={contactForm.contactEmail}
                          onChange={e => setContactForm(f => ({ ...f, contactEmail: e.target.value }))} />
                      </div>
                      <div>
                        <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                          <Phone className="w-3.5 h-3.5" /> Phone
                        </label>
                        <IntlPhoneInput kind="phone" hint={guestPhoneHint}
                          value={contactForm.contactPhone}
                          onChange={phone => setContactForm(f => {
                            // WhatsApp follows the phone while it is empty or still mirroring it
                            const follows = !f.contactWhatsapp || f.contactWhatsapp.replace(/\D/g, '') === f.contactPhone.replace(/\D/g, '')
                            return { ...f, contactPhone: phone, contactWhatsapp: follows ? phone : f.contactWhatsapp }
                          })} />
                      </div>
                      <div>
                        <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                          <MessageCircle className="w-3.5 h-3.5 text-green-500" /> WhatsApp
                          <span className="text-[10px] text-slate-300">· daily plan, feedback & AI calls</span>
                          <SameAsPhoneChip phone={contactForm.contactPhone} whatsapp={contactForm.contactWhatsapp} hint={guestPhoneHint}
                            onUse={v => setContactForm(f => ({ ...f, contactWhatsapp: v }))} />
                        </label>
                        <IntlPhoneInput kind="whatsapp" hint={guestPhoneHint}
                          value={contactForm.contactWhatsapp}
                          onChange={v => setContactForm(f => ({ ...f, contactWhatsapp: v }))} />
                        <GuestExtraNumbersEditor value={extraWa} onChange={setExtraWa} hint={guestPhoneHint}
                          states={extraWaStates} mainNumber={contactForm.contactWhatsapp || contactForm.contactPhone} />
                      </div>
                      <div>
                        <label className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                          <MapPin className="w-3.5 h-3.5" /> Home Address
                        </label>
                        <textarea className="form-textarea resize-none text-sm" rows={2} placeholder="Customer home/mailing address"
                          value={contactForm.contactAddress}
                          onChange={e => setContactForm(f => ({ ...f, contactAddress: e.target.value }))} />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {booking.contactEmail && (
                        <div className="flex items-center gap-3">
                          <Mail className="w-4 h-4 text-slate-300 flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs text-slate-400">Email</p>
                            <a href={`mailto:${booking.contactEmail as string}`} className="text-sm text-brand-600 hover:underline truncate block">{booking.contactEmail as string}</a>
                          </div>
                          <button onClick={() => { navigator.clipboard.writeText(booking.contactEmail as string); toast.success('Email copied') }} className="text-slate-300 hover:text-slate-500 flex-shrink-0"><Copy className="w-3.5 h-3.5" /></button>
                        </div>
                      )}
                      {booking.contactPhone && (
                        <div className="flex items-center gap-3">
                          <Phone className="w-4 h-4 text-slate-300 flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs text-slate-400">Phone</p>
                            <a href={`tel:${booking.contactPhone as string}`} className="text-sm text-slate-700 hover:underline">{booking.contactPhone as string}</a>
                          </div>
                          <button onClick={() => { navigator.clipboard.writeText(booking.contactPhone as string); toast.success('Phone copied') }} className="text-slate-300 hover:text-slate-500 flex-shrink-0"><Copy className="w-3.5 h-3.5" /></button>
                        </div>
                      )}
                      {booking.contactWhatsapp && (
                        <div className="flex items-center gap-3">
                          <MessageCircle className="w-4 h-4 text-green-400 flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs text-slate-400">WhatsApp</p>
                            <span className="text-sm text-slate-700">{booking.contactWhatsapp as string}</span>
                            {checkPhone(booking.contactWhatsapp as string, guestPhoneHint).state === 'valid'
                              ? <span className="ml-2 text-[10px] font-medium text-emerald-600">✓ WhatsApp-ready</span>
                              : <span className="ml-2 text-[10px] font-medium text-amber-600">⚠ missing country code</span>}
                          </div>
                          <button onClick={() => { navigator.clipboard.writeText(booking.contactWhatsapp as string); toast.success('WhatsApp number copied') }} className="text-slate-300 hover:text-slate-500 flex-shrink-0"><Copy className="w-3.5 h-3.5" /></button>
                        </div>
                      )}
                      <GuestExtraNumbersList states={extraWaStates} />
                      {booking.contactAddress && (
                        <div className="flex items-start gap-3">
                          <MapPin className="w-4 h-4 text-slate-300 flex-shrink-0 mt-0.5" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs text-slate-400">Home Address</p>
                            <p className="text-sm text-slate-700 whitespace-pre-line leading-snug">{booking.contactAddress as string}</p>
                          </div>
                          <button onClick={() => { navigator.clipboard.writeText(booking.contactAddress as string); toast.success('Address copied') }} className="text-slate-300 hover:text-slate-500 flex-shrink-0"><Copy className="w-3.5 h-3.5" /></button>
                        </div>
                      )}
                      {!booking.contactEmail && !booking.contactPhone && !booking.contactWhatsapp && !booking.contactAddress && (
                        <p className="text-xs text-slate-400 italic">No guest contact info</p>
                      )}
                    </div>
                  )}

                  {/* Live map of what this number drives — daily plan, feedback, AI calls */}
                  <ContactReachStrip
                    bookingRef={ref}
                    whatsapp={canEditContacts ? contactForm.contactWhatsapp : String(booking.contactWhatsapp ?? '')}
                    phone={canEditContacts ? contactForm.contactPhone : String(booking.contactPhone ?? '')}
                    savedWhatsapp={(booking.contactWhatsapp as string | null) ?? null}
                    hint={guestPhoneHint}
                    arrivalDate={booking.arrivalDate as string}
                    departureDate={booking.departureDate as string}
                    reloadKey={contactReachKey}
                    onOpenAiCalls={async () => { await loadTestMode(); setAiCallsModal(true) }}
                  />
                </CardBody>
              </Card>
            </div>

            {/* Save button — only for edit-capable roles */}
            {canEditContacts && (
              <div className="flex justify-end">
                <Button loading={savingContact} onClick={saveContactEdits} size="sm">
                  Save Contact Info
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Emergency Contacts (visible to staff, not clients) */}
        {canViewClientDetails && !isVnGroundLimited && emergencyContacts.length > 0 && (
          <section data-nav="Emergency Contacts" data-nav-icon="emergency">
          <Card>
            <CardHeader>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Shield className="w-4 h-4 text-red-400" /> Emergency Contacts
              </h3>
            </CardHeader>
            <CardBody className="p-0">
              <div className="divide-y divide-slate-100">
                {emergencyContacts.map((c) => (
                  <div key={c.id as string} className="flex items-center gap-4 px-4 py-3">
                    <div className="w-8 h-8 rounded-full bg-red-50 flex items-center justify-center flex-shrink-0">
                      <Phone className="w-4 h-4 text-red-400" />
                    </div>
                    <div className="flex-1">
                      <p className="text-sm font-medium text-slate-900">{c.name as string}</p>
                      <p className="text-xs text-slate-500">{c.relationship as string}</p>
                    </div>
                    <a href={`tel:${c.phone as string}`} className="text-sm font-mono text-brand-600 hover:underline">
                      {c.phone as string}
                    </a>
                  </div>
                ))}
              </div>
            </CardBody>
          </Card>
          </section>
        )}

        {/* Itinerary — a Hotel Only guest fills their own days, so any itinerary
            the TC happened to carry is not shown as something we operate. */}
        {!hoWaives('itinerary') && itinerary.length > 0 && (
          <section data-nav="Itinerary" data-nav-icon="itinerary">
          <Card>
            <CardHeader><h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-400" /> Itinerary ({itinerary.length} days)
            </h3></CardHeader>
            <CardBody className="p-0">
              {/* The map that used to sit beside these days now opens the page
                  — see the Journey Map section above. */}
              <div>
                <div className="divide-y divide-slate-100">
                  {itinerary.map((item, idx) => {
                    // A day with several activities is several rows; show its
                    // route once, on the first row, and not when it is the title.
                    const route = routeByDay.get(item.dayNo as number)
                    const firstOfDay = idx === 0 || itinerary[idx - 1].dayNo !== item.dayNo
                    const showRoute = !!route
                      && firstOfDay
                      && route.trim().toLowerCase() !== String(item.title ?? '').trim().toLowerCase()
                    // The day's destination overview, once per day and kept
                    // apart from the activity's own description — the same
                    // layout as the confirmation voucher.
                    const overview = firstOfDay ? overviewByDay.get(item.dayNo as number) : undefined
                    return (
                    <div key={item.id as string} className="flex gap-4 px-6 py-4">
                      <div className="flex-shrink-0 text-center">
                        <div className="w-9 h-9 rounded-full bg-brand-50 border-2 border-brand-200 flex items-center justify-center">
                          <span className="text-brand-700 text-xs font-bold">D{item.dayNo as number}</span>
                        </div>
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-slate-900">{item.title as string}</p>
                          <span className="text-xs text-slate-400">{formatDate(item.date as string)}</span>
                        </div>
                        {showRoute && (
                          <p className="text-xs font-medium text-brand-700 mt-0.5">
                            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mr-1">Route</span>
                            {route}
                          </p>
                        )}
                        {overview && (
                          <details className="mt-1 group">
                            <summary className="cursor-pointer text-[10px] uppercase tracking-wider text-slate-400 font-semibold hover:text-slate-600">
                              Day overview
                            </summary>
                            <p className="text-xs text-slate-400 italic mt-1 whitespace-pre-line">{overview}</p>
                          </details>
                        )}
                        {item.description && <p className="text-xs text-slate-500 mt-1">{item.description as string}</p>}
                      </div>
                    </div>
                    )
                  })}
                </div>
              </div>
            </CardBody>
          </Card>
          </section>
        )}

        {/* Package & Notes sections — shown when any are populated, and always
            for an editor, who may be adding the first note to a booking that
            arrived without one. */}
        {(canEditBooking || booking.valueAddedServices || booking.packageIncludes || booking.packageExcludes ||
          booking.importantNotes || booking.tips || booking.otherNote || booking.clientRequest ||
          booking.terms || booking.exclusions || booking.policyNotes) && (
          <section data-nav="Package & Notes" data-nav-icon="notes">
          <Card>
            <CardHeader
              action={canEditBooking && (
                pkgEditing ? (
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setPkgEditing(false)} disabled={savingPkg}>
                      Cancel
                    </Button>
                    <Button size="sm" loading={savingPkg} onClick={savePackageNotes} icon={<Save className="w-3.5 h-3.5" />}>
                      Save
                    </Button>
                  </div>
                ) : (
                  <button
                    onClick={openPkgEdit}
                    className="text-xs text-brand-600 hover:underline flex items-center gap-1"
                  >
                    <Edit2 className="w-3 h-3" /> Edit
                  </button>
                )
              )}
            >
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-slate-400" /> Package Details &amp; Notes
              </h3>
            </CardHeader>
            <CardBody className="space-y-4">
              {/* A fetch from AppleSystem that disagreed with an edit here stops
                  rather than overwriting it. The decision is made on the
                  "Fetch Data from API" control at the top of the page — this is
                  only the pointer to it, so it cannot be missed by someone who
                  is reading the text rather than syncing it. */}
              {pendingNoteConflicts.length > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
                  <p className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" />
                    AppleSystem has different text for{' '}
                    {pendingNoteConflicts
                      .map((f: string) => PACKAGE_NOTE_FIELDS.find(p => p.key === f)?.label ?? f)
                      .join(', ')}
                  </p>
                  <p className="mt-0.5 text-[11px] text-amber-900">
                    Nothing was overwritten. Use <strong>Fetch Data from API</strong> at the top of this
                    page to replace or skip each one.
                  </p>
                </div>
              )}

              {pkgEditing ? (
                <>
                  <p className="text-xs text-slate-500">
                    Editing a field marks it as yours. The next fetch from AppleSystem will ask before
                    replacing it instead of overwriting it silently.
                  </p>
                  {PACKAGE_NOTE_FIELDS.map(f => (
                    <div key={f.key}>
                      <label className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1 flex items-center gap-2">
                        {f.label}
                        {f.fromApi && <span className="normal-case tracking-normal text-slate-400">· from AppleSystem</span>}
                      </label>
                      <textarea
                        className="form-textarea text-sm w-full"
                        rows={Math.min(12, Math.max(3, (pkgForm[f.key] ?? '').split('\n').length + 1))}
                        placeholder={`One line per item — ${f.label.toLowerCase()}`}
                        value={pkgForm[f.key] ?? ''}
                        onChange={e => setPkgForm(v => ({ ...v, [f.key]: e.target.value }))}
                      />
                    </div>
                  ))}
                </>
              ) : (
                <>
                  {PACKAGE_NOTE_FIELDS.filter(f => booking[f.key]).map(f => (
                    <div key={f.key}>
                      <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1 flex items-center gap-2">
                        {f.label}
                        {noteFieldEdits[f.key] && (
                          <span
                            className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold normal-case tracking-normal text-slate-500"
                            title={`Edited here by ${noteFieldEdits[f.key].by} on ${formatDateTime(noteFieldEdits[f.key].at)} — a sync will ask before replacing it`}
                          >
                            <Edit2 className="w-2.5 h-2.5" /> edited
                          </span>
                        )}
                      </p>
                      <p className="text-sm text-slate-700 whitespace-pre-line">{booking[f.key] as string}</p>
                    </div>
                  ))}
                  {PACKAGE_NOTE_FIELDS.every(f => !booking[f.key]) && (
                    <p className="text-xs text-slate-400 italic">
                      No package details or notes recorded yet.
                    </p>
                  )}
                </>
              )}
            </CardBody>
          </Card>
          </section>
        )}

        {/* Aahaas B2C: the store's figures in both currencies, channel, guest email, invoice */}
        {(booking as any).isB2c && !isVnGroundLimited && (
          <B2cOrderPanel bookingRef={ref} />
        )}

        {/* Aahaas B2C: AahaasFlow's view — journey, products, documents, P&L */}
        {(booking as any).isB2c && !isVnGroundLimited && (
          <B2cFlowPanel bookingRef={ref} />
        )}

        {/* Aahaas B2C: the Accounts B2C P&L (charged sale, transport, header
            discount, service charges at cost) — OPS's own import-time P&L
            leaves transport and the order discount out, so it is not shown. */}
        {(booking as any).isB2c && !isVnGroundLimited && hasPermission(role, 'pnl:read') && (
          <section data-nav="P&L Summary" data-nav-icon="pnl">
          <B2cAccountsPnlPanel bookingRef={ref} variant="summary" />
          </section>
        )}

        {/* P&L Summary (if available + permitted) */}
        {pnl && !isVnGroundLimited && !(booking as any).isB2c && (
          <section data-nav="P&L Summary" data-nav-icon="pnl">
          <Card>
            <CardHeader
              action={
                <Link href={`/dashboard/bookings/${ref}/pnl`} className="text-xs text-brand-600 hover:underline flex items-center gap-1">
                  Full P&L <ChevronRight className="w-3 h-3" />
                </Link>
              }
            >
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-slate-400" /> P&L Summary
              </h3>
            </CardHeader>
            <CardBody>
              <div className="grid grid-cols-3 gap-6 text-center">
                <div>
                  <p className="text-xs text-slate-500">Revenue</p>
                  <p className="text-xl font-bold text-slate-900 mt-1">{formatCurrency(pnl.totalRevenue as number)}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Cost</p>
                  <p className="text-xl font-bold text-slate-900 mt-1">{formatCurrency(pnl.totalCost as number)}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Profit</p>
                  <p className={`text-xl font-bold mt-1 ${(pnl.profit as number) >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                    {formatCurrency(pnl.profit as number)}
                  </p>
                </div>
              </div>
            </CardBody>
          </Card>
          </section>
        )}

        {/* Client invoice & payments — read live from the accounts database.
            Not gated to the accounts roles the way the P&L panels are: this is
            what the client was billed and what they have paid, which is the
            question every desk asks about a booking, and none of it is supplier
            cost. The VN ground desk, whose view is deliberately narrow, is the
            one exception. */}
        {!isVnGroundLimited && (
          <section data-nav="Invoice & Payments" data-nav-icon="invoice">
          <InvoicePaymentPanel bookingRef={ref} />
          </section>
        )}

        {/* Detailed P&L — the Accounts system's costing sheet for this booking,
            matched on the IS number. Replaces the old linked "Accounts PNL
            record" panel: the sheet itself is what every desk actually reads.
            Ticket creation is deliberately not triggered here — that stays on
            the dedicated P&L page, which owns the ticket list it refreshes. */}
        {['AC_USER', 'BT_USER', 'GT_VN_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
          <section data-nav="Detailed P&L" data-nav-icon="accounts">
          {/* A store order has no IS-number costing sheet; its P&L is the
              Accounts B2C P&L — the same figures as the Accounts B2C PNL modal. */}
          {(booking as any).isB2c
            ? <B2cAccountsPnlPanel bookingRef={ref} variant="full" />
            : <DetailedPnlPanel bookingRef={ref} role={role} inline />}
          </section>
        )}

        {/* Status history */}
        {!isVnGroundLimited && (
        <section data-nav="Activity Log" data-nav-icon="history">
        <Card>
          <CardHeader><h3 className="text-sm font-semibold text-slate-900">Activity Log</h3></CardHeader>
          <CardBody className="p-0">
            <div className="divide-y divide-slate-100">
              {statusEvents.slice(0, 8).map((ev) => (
                <div key={ev.id} className="flex items-start gap-3 px-6 py-3">
                  <div className="w-2 h-2 rounded-full bg-brand-400 mt-1.5 flex-shrink-0" />
                  <div className="flex-1">
                    <p className="text-xs text-slate-700">
                      <span className="font-medium">{ev.actor?.name}</span>
                      {' '}{ev.toState}
                      {Boolean(ev.note) && <span className="text-slate-500"> — {String(ev.note)}</span>}
                    </p>
                    <p className="text-[10px] text-slate-400 mt-0.5">{formatDate(ev.createdAt, 'dd MMM yyyy, HH:mm')}</p>
                  </div>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
        </section>
        )}

        {/* Checklist VN 2.1v — this tour's block from the VN desk's live Excel
            checklist, mirrored every 2 hours. Read-only; the panel carries its
            own data-nav section. */}
        {booking.operationCountry === 'VIETNAM' && canViewChecklist(role) && (
          <VnSheetChecklistPanel bookingRef={ref} />
        )}
      </div>

      {/* OneDrive folder picker */}
      {folderEditOpen && (
        <OneDriveFolderPicker
          open={folderEditOpen}
          onClose={() => setFolderEditOpen(false)}
          onSelect={(url) => saveFolder(url || null)}
          bookingRef={ref}
          isNumber={booking?.isNumber}
          agentBookingId={booking?.agentBookingId}
          arrivalDate={booking?.arrivalDate ? new Date(booking.arrivalDate).toISOString().slice(0, 10) : undefined}
          currentUrl={booking?.onedriveFolderUrl ? String(booking.onedriveFolderUrl) : null}
        />
      )}

      {/* Change request / Client Confirm modal */}
      <Modal
        open={changeModal}
        onClose={() => setChangeModal(false)}
        title={
          pendingAction === 'verify' ? 'Confirm Client Confirmation' :
          pendingAction === 'resubmit' ? 'Resubmit with Correction Note' :
          'Request Changes from Booking Team'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setChangeModal(false)}>Cancel</Button>
            <Button
              loading={!!actionLoading}
              variant={pendingAction === 'change-request' ? 'danger' : 'primary'}
              onClick={() => {
                doTransition(pendingAction, { notes: note, note }).then(() => { setChangeModal(false); setNote('') })
              }}
            >
              {pendingAction === 'verify' ? 'Confirm' : pendingAction === 'resubmit' ? 'Resubmit' : 'Send Request'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {pendingAction === 'verify' && (
            <p className="text-sm text-slate-600 bg-teal-50 border border-teal-100 rounded-lg px-4 py-3">
              Confirm that you have spoken with the agent/client and they have confirmed the booking details.
            </p>
          )}
          <div>
            <label className="form-label">
              {pendingAction === 'verify' ? 'Confirmation notes (optional)' :
               pendingAction === 'resubmit' ? 'What was corrected?' :
               'What needs to be changed?'}
            </label>
            <textarea
              className="form-textarea"
              rows={4}
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder={
                pendingAction === 'verify' ? 'e.g. Spoke with Vikas, all details confirmed, reconfirm call on Day-1...' :
                pendingAction === 'resubmit' ? 'Describe the correction made...' :
                'Describe the change required...'
              }
            />
          </div>
        </div>
      </Modal>

      {/* Edit Booking Modal */}
      <Modal
        open={editBookingModal}
        onClose={() => setEditBookingModal(false)}
        title="Edit Booking Details"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditBookingModal(false)}>Cancel</Button>
            <Button loading={savingBooking} onClick={saveBookingEdits}>Save Changes</Button>
          </>
        }
      >
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2 sm:col-span-1">
              <label className="form-label">Agent / Company</label>
              <input className="form-input" value={bookingForm.agent}
                onChange={e => setBookingForm(f => ({ ...f, agent: e.target.value }))} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="form-label">File Handler</label>
              <input className="form-input" value={bookingForm.fileHandler}
                onChange={e => setBookingForm(f => ({ ...f, fileHandler: e.target.value }))} />
            </div>
            <div>
              <label className="form-label">Agent Booking ID</label>
              <input className="form-input" value={bookingForm.agentBookingId}
                onChange={e => setBookingForm(f => ({ ...f, agentBookingId: e.target.value }))} />
            </div>
            <div>
              <label className="form-label">Currency</label>
              <select className="form-select" value={bookingForm.currency}
                onChange={e => setBookingForm(f => ({ ...f, currency: e.target.value }))}>
                {['USD', 'AUD', 'SGD', 'GBP', 'EUR', 'INR', 'VND'].map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="form-label">Arrival Date</label>
              <input type="date" className="form-input" value={bookingForm.arrivalDate}
                onChange={e => setBookingForm(f => ({ ...f, arrivalDate: e.target.value }))} />
            </div>
            <div>
              <label className="form-label">Departure Date</label>
              <input type="date" className="form-input" value={bookingForm.departureDate}
                onChange={e => setBookingForm(f => ({ ...f, departureDate: e.target.value }))} />
            </div>
            <div>
              <label className="form-label">Adults</label>
              <input type="number" min="0" className="form-input" value={bookingForm.paxAdults}
                onChange={e => setBookingForm(f => ({ ...f, paxAdults: e.target.value }))} />
            </div>
            <div>
              <label className="form-label">Children</label>
              <input type="number" min="0" className="form-input" value={bookingForm.paxChildren}
                onChange={e => setBookingForm(f => ({ ...f, paxChildren: e.target.value }))} />
            </div>
            <div>
              <label className="form-label">Infants</label>
              <input type="number" min="0" className="form-input" value={bookingForm.paxInfants}
                onChange={e => setBookingForm(f => ({ ...f, paxInfants: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">Quoted Total</label>
              <input type="number" className="form-input" value={bookingForm.quotedTotal}
                onChange={e => setBookingForm(f => ({ ...f, quotedTotal: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">Terms & Conditions</label>
              <textarea rows={3} className="form-textarea" value={bookingForm.terms}
                onChange={e => setBookingForm(f => ({ ...f, terms: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">Exclusions</label>
              <textarea rows={2} className="form-textarea" value={bookingForm.exclusions}
                onChange={e => setBookingForm(f => ({ ...f, exclusions: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">Value Added Services</label>
              <textarea rows={2} className="form-textarea" value={bookingForm.valueAddedServices}
                onChange={e => setBookingForm(f => ({ ...f, valueAddedServices: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">Above Package Includes</label>
              <textarea rows={3} className="form-textarea" value={bookingForm.packageIncludes}
                onChange={e => setBookingForm(f => ({ ...f, packageIncludes: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">The Above Package Excludes</label>
              <textarea rows={3} className="form-textarea" value={bookingForm.packageExcludes}
                onChange={e => setBookingForm(f => ({ ...f, packageExcludes: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">Important Notes</label>
              <textarea rows={2} className="form-textarea" value={bookingForm.importantNotes}
                onChange={e => setBookingForm(f => ({ ...f, importantNotes: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">Tips</label>
              <textarea rows={2} className="form-textarea" value={bookingForm.tips}
                onChange={e => setBookingForm(f => ({ ...f, tips: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">Other Note</label>
              <textarea rows={2} className="form-textarea" value={bookingForm.otherNote}
                onChange={e => setBookingForm(f => ({ ...f, otherNote: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">Client Request</label>
              <textarea rows={2} className="form-textarea" value={bookingForm.clientRequest}
                onChange={e => setBookingForm(f => ({ ...f, clientRequest: e.target.value }))} />
            </div>
            <div className="col-span-2">
              <label className="form-label">Amendment Note</label>
              <input className="form-input" placeholder="e.g. Room upgrade requested"
                value={bookingForm.amendmentNote}
                onChange={e => setBookingForm(f => ({ ...f, amendmentNote: e.target.value }))} />
            </div>
          </div>
        </div>
      </Modal>

      {/* Edit Accommodation Modal */}
      <Modal
        open={editAccomModal}
        onClose={() => { setEditAccomModal(false); setNewAccoms([]); setAccomEdits({}); setDeletedAccomIds([]) }}
        title="Edit Accommodation Details"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setEditAccomModal(false); setNewAccoms([]); setAccomEdits({}); setDeletedAccomIds([]) }}>Cancel</Button>
            <Button loading={savingAccom} onClick={saveAccomEdits}>Save Changes</Button>
          </>
        }
      >
        <div className="space-y-5">
          <p className="text-xs text-slate-500 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
            Use this for critical room or hotel changes only. P&L is not automatically updated.
          </p>
          {accommodations
            .filter((a) => !deletedAccomIds.includes(a.id as string))
            .map((a) => (
            <div key={a.id as string} className="border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                  {a.city as string} · {formatDate(a.checkIn as string)} – {formatDate(a.checkOut as string)}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (!window.confirm(`Delete accommodation "${String(a.hotel ?? a.city ?? 'this stay')}"?`)) return
                    setDeletedAccomIds(prev => prev.includes(a.id as string) ? prev : [...prev, a.id as string])
                    setAccomEdits(prev => {
                      const next = { ...prev }
                      delete next[a.id as string]
                      return next
                    })
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 hover:bg-red-50 px-2 py-1 rounded-md transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="form-label">Hotel Name</label>
                  <input className="form-input"
                    value={(accomEdits[a.id as string]?.hotel ?? a.hotel) as string}
                    onChange={e => setAccomEdits(prev => ({ ...prev, [a.id as string]: { ...prev[a.id as string], hotel: e.target.value } }))} />
                </div>
                <div className="col-span-2">
                  <ArrangementPicker
                    value={(accomEdits[a.id as string]?.ownArrangement ?? isOwnArrangement(a)) as boolean}
                    onChange={v => setAccomEdits(prev => ({ ...prev, [a.id as string]: { ...prev[a.id as string], ownArrangement: v } }))} />
                </div>
                <div>
                  <label className="form-label">Room Type</label>
                  <input className="form-input" placeholder="e.g. Deluxe Twin"
                    value={(accomEdits[a.id as string]?.roomType ?? a.roomType ?? '') as string}
                    onChange={e => setAccomEdits(prev => ({ ...prev, [a.id as string]: { ...prev[a.id as string], roomType: e.target.value } }))} />
                </div>
                <div>
                  <label className="form-label">Meal Plan</label>
                  <input className="form-input" placeholder="e.g. Bed & Breakfast"
                    value={(accomEdits[a.id as string]?.mealType ?? a.mealType ?? '') as string}
                    onChange={e => setAccomEdits(prev => ({ ...prev, [a.id as string]: { ...prev[a.id as string], mealType: e.target.value } }))} />
                </div>
                <div className="col-span-2">
                  <label className="form-label">Contact Number</label>
                  <input className="form-input" placeholder="+84 ..."
                    value={(accomEdits[a.id as string]?.contact ?? a.contact ?? '') as string}
                    onChange={e => setAccomEdits(prev => ({ ...prev, [a.id as string]: { ...prev[a.id as string], contact: e.target.value } }))} />
                </div>
                <div className="col-span-2">
                  <div className="flex items-baseline justify-between mb-1">
                    <label className="form-label mb-0">Hotel Address</label>
                    {(() => {
                      const addr = String(accomEdits[a.id as string]?.address ?? a.address ?? '').trim()
                      if (!addr) return null
                      return (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${a.hotel ?? ''} ${addr}`.trim())}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-medium text-brand-600 hover:text-brand-700 inline-flex items-center gap-1"
                        >
                          <MapPin className="w-3 h-3" /> Check on Maps
                        </a>
                      )
                    })()}
                  </div>
                  {/* A textarea, not a single-line box: a Vietnamese street
                      address runs past the width of the field and the desk was
                      typing into a box it could not read back. */}
                  <textarea
                    className="form-textarea resize-none text-sm"
                    rows={2}
                    placeholder="Street, ward / district, city — as the hotel writes it"
                    value={(accomEdits[a.id as string]?.address ?? a.address ?? '') as string}
                    onChange={e => setAccomEdits(prev => ({ ...prev, [a.id as string]: { ...prev[a.id as string], address: e.target.value } }))} />
                </div>
              </div>
            </div>
          ))}

          {/* New hotel rows */}
          {newAccoms.map((newA, idx) => (
            <div key={idx} className="border border-brand-200 bg-brand-50/30 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-brand-600 uppercase tracking-wide">New Hotel</p>
                <button
                  type="button"
                  onClick={() => setNewAccoms(prev => prev.filter((_, i) => i !== idx))}
                  className="p-1 rounded text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="form-label">City *</label>
                  <input className="form-input" placeholder="e.g. Kuala Lumpur"
                    value={newA.city}
                    onChange={e => setNewAccoms(prev => prev.map((a, i) => i === idx ? { ...a, city: e.target.value } : a))} />
                </div>
                <div>
                  <label className="form-label">Room Type</label>
                  <input className="form-input" placeholder="e.g. Deluxe Twin"
                    value={newA.roomType}
                    onChange={e => setNewAccoms(prev => prev.map((a, i) => i === idx ? { ...a, roomType: e.target.value } : a))} />
                </div>
                <div className="col-span-2">
                  <label className="form-label">Hotel Name *</label>
                  <input className="form-input" placeholder="e.g. Holiday Inn Express..."
                    value={newA.hotel}
                    onChange={e => setNewAccoms(prev => prev.map((a, i) => i === idx ? { ...a, hotel: e.target.value } : a))} />
                </div>
                <div className="col-span-2">
                  <ArrangementPicker
                    value={newA.ownArrangement}
                    onChange={v => setNewAccoms(prev => prev.map((a, i) => i === idx ? { ...a, ownArrangement: v } : a))} />
                </div>
                <div>
                  <label className="form-label">Check-in *</label>
                  <input type="date" className="form-input"
                    value={newA.checkIn}
                    onChange={e => setNewAccoms(prev => prev.map((a, i) => i === idx ? { ...a, checkIn: e.target.value } : a))} />
                </div>
                <div>
                  <label className="form-label">Check-out *</label>
                  <input type="date" className="form-input"
                    value={newA.checkOut}
                    onChange={e => setNewAccoms(prev => prev.map((a, i) => i === idx ? { ...a, checkOut: e.target.value } : a))} />
                </div>
                <div>
                  <label className="form-label">Meal Plan</label>
                  <input className="form-input" placeholder="e.g. Bed & Breakfast"
                    value={newA.mealType}
                    onChange={e => setNewAccoms(prev => prev.map((a, i) => i === idx ? { ...a, mealType: e.target.value } : a))} />
                </div>
                <div>
                  <label className="form-label">Contact Number</label>
                  <input className="form-input" placeholder="+60 ..."
                    value={newA.contact}
                    onChange={e => setNewAccoms(prev => prev.map((a, i) => i === idx ? { ...a, contact: e.target.value } : a))} />
                </div>
                <div className="col-span-2">
                  <label className="form-label">Hotel Address</label>
                  <textarea
                    className="form-textarea resize-none text-sm"
                    rows={2}
                    placeholder="Street, ward / district, city — as the hotel writes it"
                    value={newA.address}
                    onChange={e => setNewAccoms(prev => prev.map((a, i) => i === idx ? { ...a, address: e.target.value } : a))} />
                </div>
              </div>
            </div>
          ))}

          {/* Add hotel button */}
          <button
            type="button"
            onClick={() => setNewAccoms(prev => [...prev, { city: '', hotel: '', checkIn: '', checkOut: '', roomType: '', mealType: '', contact: '', address: '', ownArrangement: null }])}
            className="flex items-center justify-center gap-2 w-full p-3 border-2 border-dashed border-slate-200 rounded-xl text-sm text-slate-500 hover:border-brand-400 hover:text-brand-600 hover:bg-brand-50 transition-colors"
          >
            <Plus className="w-4 h-4" /> Add Another Hotel
          </button>
        </div>
      </Modal>

      {/* Edit Passenger Modal */}
      <Modal
        open={editPassengerModal}
        onClose={() => { setEditPassengerModal(false); setPassengerEditList([]) }}
        title="Edit Passengers"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setEditPassengerModal(false); setPassengerEditList([]) }}>Cancel</Button>
            <Button loading={savingPassengers} onClick={savePassengerEdits}>Save Changes</Button>
          </>
        }
      >
        <div className="space-y-5">
          <p className="text-xs text-slate-500 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 flex items-center gap-2">
            <Users className="w-3.5 h-3.5 text-blue-500 flex-shrink-0" />
            Edit passenger details, add new passengers, or remove passengers from this booking.
          </p>

          <div className="space-y-3">
            {passengerEditList.filter(p => !p._deleted).map((p, idx) => (
              <div key={p._key} className="border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                    Passenger {idx + 1}{p._isNew ? ' · New' : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      if (!window.confirm(`Delete passenger "${p.name || 'this passenger'}"?`)) return
                      deletePassengerRow(p._key)
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 hover:bg-red-50 px-2 py-1 rounded-md transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="form-label">Name *</label>
                    <input
                      className="form-input"
                      value={p.name}
                      onChange={e => updatePassengerRow(p._key, 'name', e.target.value)}
                      placeholder="Full name"
                    />
                  </div>
                  <div>
                    <label className="form-label">Type</label>
                    <select
                      className="form-select"
                      value={p.type}
                      onChange={e => updatePassengerRow(p._key, 'type', e.target.value)}
                    >
                      <option value="ADULT">Adult</option>
                      <option value="CHILD">Child</option>
                    </select>
                  </div>
                  <div>
                    <label className="form-label">Age</label>
                    <input
                      type="number"
                      className="form-input"
                      value={p.age}
                      onChange={e => updatePassengerRow(p._key, 'age', e.target.value)}
                      placeholder="Optional"
                    />
                  </div>
                  <div>
                    <label className="form-label">Passport</label>
                    <input
                      className="form-input"
                      value={p.passport}
                      onChange={e => updatePassengerRow(p._key, 'passport', e.target.value)}
                      placeholder="Passport no."
                    />
                  </div>
                  <div>
                    <label className="form-label">Nationality</label>
                    <input
                      className="form-input"
                      value={p.nationality}
                      onChange={e => updatePassengerRow(p._key, 'nationality', e.target.value)}
                      placeholder="Nationality"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="form-label">Contact</label>
                    <input
                      className="form-input"
                      value={p.contact}
                      onChange={e => updatePassengerRow(p._key, 'contact', e.target.value)}
                      placeholder="Phone number"
                    />
                  </div>
                  <div className="sm:col-span-2 flex items-center gap-2">
                    <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={p.isLead}
                        onChange={e => updatePassengerRow(p._key, 'isLead', e.target.checked)}
                      />
                      Lead passenger
                    </label>
                  </div>
                </div>
              </div>
            ))}

            <Button type="button" variant="ghost" size="sm" icon={<Plus className="w-3 h-3" />}
              onClick={addPassengerRow}>
              Add Passenger
            </Button>
          </div>
        </div>
      </Modal>

      {/* Cancel modal */}
      <Modal
        open={cancelModal}
        onClose={() => setCancelModal(false)}
        title="Request Booking Cancellation"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelModal(false)}>Keep Booking</Button>
            <Button
              variant="danger"
              loading={actionLoading === 'cancel'}
              onClick={() => {
                const reason = (cancelReason || DEFAULT_CANCEL_REASON).trim()
                if (!reason) { toast.error('Please provide a reason'); return }
                const fees = cancelFees
                  .map(f => ({ note: f.note.trim(), amount: Number(f.amount) || 0 }))
                  .filter(f => f.note || f.amount > 0)
                // Nothing is sent yet — the emailed code has to be confirmed first.
                setCancelVerify({ reason, fees })
              }}
            >
              Send for Accounts Approval
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-red-200 bg-red-50 p-3">
            <p className="text-xs font-semibold text-red-700 uppercase tracking-wide">
              You are requesting cancellation of {ref}
            </p>
            <p className="mt-1 text-xs text-red-600 leading-relaxed">
              The booking is not cancelled straight away. It moves to <strong>Pending Approval —
              Accounts Team</strong> and the accounts desk is emailed. Once they approve, the booking
              becomes <strong>Confirmed Cancellation</strong> and the cancellation notice is sent
              automatically.
            </p>
          </div>

          {daysUntil <= 21 && daysUntil > 0 && (
            <div className="flex items-start gap-2 p-3 bg-orange-50 border border-orange-200 rounded-lg">
              <AlertCircle className="w-4 h-4 text-orange-500 flex-shrink-0 mt-0.5" />
              <p className="text-xs text-orange-700 font-medium">
                Warning: 100% cancellation penalty applies (within 21-day window)
              </p>
            </div>
          )}

          {/* Auto-filled from the signed-in account — read only */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="form-label">Requested By</label>
              <input className="form-input bg-slate-50 text-slate-600 cursor-not-allowed"
                value={session?.user?.name ?? '—'} readOnly disabled />
            </div>
            <div>
              <label className="form-label">Account Email</label>
              <input className="form-input bg-slate-50 text-slate-600 cursor-not-allowed"
                value={session?.user?.email ?? '—'} readOnly disabled />
            </div>
          </div>

          <div>
            <label className="form-label">Reason to Cancel Booking *</label>
            <textarea className="form-textarea" rows={3}
              value={cancelReason}
              onChange={e => setCancelReason(e.target.value)}
              placeholder={DEFAULT_CANCEL_REASON} />
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-400">
                Leave blank to use the default reason.
              </p>
              {cancelReason !== DEFAULT_CANCEL_REASON && (
                <button type="button"
                  onClick={() => setCancelReason(DEFAULT_CANCEL_REASON)}
                  className="text-[11px] font-medium text-brand-600 hover:underline">
                  Use default reason
                </button>
              )}
            </div>
          </div>

          {/* Cancellation fees — optional list of { note, amount } lines with a live total. */}
          <div className="border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between">
              <label className="form-label mb-0">Cancellation Fees</label>
              <span className="text-[11px] text-slate-400">Optional</span>
            </div>
            <div className="mt-2 space-y-2">
              {cancelFees.map((fee, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    className="form-input flex-1"
                    placeholder="Fee note (e.g. Hotel non-refundable)"
                    value={fee.note}
                    onChange={e => setCancelFees(prev => prev.map((f, idx) => idx === i ? { ...f, note: e.target.value } : f))}
                  />
                  <input
                    type="number" min="0" step="0.01"
                    className="form-input w-28 text-right"
                    placeholder="0.00"
                    value={fee.amount}
                    onChange={e => setCancelFees(prev => prev.map((f, idx) => idx === i ? { ...f, amount: e.target.value } : f))}
                  />
                  <button
                    type="button"
                    onClick={() => setCancelFees(prev => prev.length > 1 ? prev.filter((_, idx) => idx !== i) : [{ note: '', amount: '' }])}
                    className="shrink-0 rounded-md p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    aria-label="Remove fee line"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
            <div className="mt-2 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setCancelFees(prev => [...prev, { note: '', amount: '' }])}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-600 hover:underline"
              >
                <Plus className="h-3.5 w-3.5" /> Add fee line
              </button>
              <p className="text-sm font-semibold text-slate-700">
                Total: {formatCurrency(
                  cancelFees.reduce((s, f) => s + (Number(f.amount) || 0), 0),
                  (booking as any).currency ?? 'USD',
                )}
              </p>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed border-t border-slate-100 pt-3">
            An approval request goes to the accounts team now. The full cancellation notice
            (you + the operations desk — Senthoor, Venkadesh, Amala, Mahamood, Shahila, Shafiya)
            is sent automatically once accounts approve.
          </p>
        </div>
      </Modal>

      {/* ── Step two for a cancellation: the code emailed to the requester ──
          Rendered over the cancellation form, which stays filled in behind it,
          so backing out here loses nothing and changes nothing. */}
      {cancelVerify && (
        <VerificationModal
          open
          action="BOOKING_CANCEL"
          bookingRef={ref}
          confirmLabel="Confirm & Send for Approval"
          summary={
            <>
              Booking <strong>{ref}</strong> will be sent to the accounts team as a cancellation
              request. When they approve it, the booking is cancelled and the cancellation notice
              goes out to the agent and the operations desk automatically.
            </>
          }
          onClose={() => setCancelVerify(null)}
          onVerified={async cred => {
            const res = await fetch(`/api/bookings/${ref}/cancel`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...cancelVerify, ...cred }),
            })
            const json = await res.json()
            if (!json.success) throw new Error(json.error ?? 'Cancellation failed')
            toast.success(json.message ?? 'Cancellation sent to the accounts team for approval')
            setCancelVerify(null)
            setCancelModal(false)
            setCancelReason('')
            setCancelFees([{ note: '', amount: '' }])
            await load()
          }}
        />
      )}

      {/* ── Step two for a delete ─────────────────────────────────────── */}
      {deleteVerify && (
        <VerificationModal
          open
          action="BOOKING_DELETE"
          bookingRef={ref}
          confirmLabel="Delete Permanently"
          summary={
            <>
              Booking <strong>{ref}</strong> and everything attached to it — passengers, flights,
              hotels, agenda and PNL — will be erased. This cannot be undone and the booking cannot
              be recovered afterwards. If there is any chance it comes back, cancel it instead.
            </>
          }
          onClose={() => setDeleteVerify(false)}
          onVerified={async cred => {
            const res = await fetch(`/api/bookings/${ref}`, {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(cred),
            })
            const json = await res.json()
            if (!json.success) throw new Error(json.error ?? 'Delete failed')
            toast.success(json.message ?? 'Booking deleted')
            setDeleteVerify(false)
            router.push('/dashboard/bookings')
          }}
        />
      )}

      {/* ── Customer Feedback Modal (Complete Trip) ─────────────────── */}
      <Modal
        open={feedbackModal}
        onClose={() => setFeedbackModal(false)}
        title={status === 'COMPLETED' ? 'Customer Feedback' : 'Customer Feedback — Complete Trip'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setFeedbackModal(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={feedbackSaving}
              onClick={saveFeedbackAndComplete}
            >
              {status === 'COMPLETED' ? 'Save Feedback' : <>Save &amp; Complete Trip</>}
            </Button>
          </>
        }
      >
        <div className="space-y-5">
          <div className="flex items-start gap-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <AlertCircle className="w-4 h-4 text-blue-500 flex-shrink-0 mt-0.5" />
            <p className="text-xs text-blue-700">
              {status === 'COMPLETED'
                ? 'Update the customer feedback recorded for this trip. It stays visible on the booking details page.'
                : "Record the customer's feedback before completing the trip. This will be saved by the TE team."}
            </p>
          </div>

          {/* Star rating */}
          <div>
            <label className="form-label mb-2">Customer Rating</label>
            <div className="flex items-center gap-2">
              {[1, 2, 3, 4, 5].map(star => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setFeedbackRating(star === feedbackRating ? 0 : star)}
                  className={`text-2xl transition-transform hover:scale-110 ${
                    star <= feedbackRating ? 'text-yellow-400' : 'text-slate-200'
                  }`}
                >
                  ★
                </button>
              ))}
              {feedbackRating > 0 && (
                <span className="text-sm text-slate-500 ml-1">{feedbackRating} / 5</span>
              )}
            </div>
          </div>

          {/* Comment */}
          <div>
            <label className="form-label">Customer Review / Comment</label>
            <textarea
              className="form-textarea"
              rows={4}
              placeholder="Write the customer's feedback here..."
              value={feedbackComment}
              onChange={e => setFeedbackComment(e.target.value)}
            />
          </div>
        </div>
      </Modal>

      {/* ── Edit Flight Details Modal ────────────────────────────────── */}
      <Modal
        open={editFlightModal}
        onClose={() => setEditFlightModal(false)}
        title="Update Flight Details"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditFlightModal(false)}>Cancel</Button>
            <Button loading={savingFlights} onClick={saveFlightEdits}>Save Changes</Button>
          </>
        }
      >
        <div className="space-y-5">
          <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-lg">
            <AlertCircle className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" />
            <p className="text-xs text-amber-700">
              Use for emergency flight changes only — cancellations, reschedules, or missing flights.
              This change will be recorded in the activity log.
            </p>
          </div>

          <div>
            <label className="form-label">Reason for change <span className="text-slate-400 font-normal">(optional)</span></label>
            <textarea
              className="form-textarea"
              rows={2}
              placeholder="e.g. Flight VN123 cancelled — replaced with VN456 departing 14:30"
              value={flightChangeReason}
              onChange={e => setFlightChangeReason(e.target.value)}
            />
          </div>

          <div className="space-y-4">
            {flightEditList.filter(f => !f._deleted).map((f) => (
              <div key={f._key} className={`border rounded-xl p-4 space-y-3 ${f._isNew ? 'border-brand-300 bg-brand-50/30' : 'border-slate-200'}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                    {f._isNew ? 'New Flight' : `Flight ${f.flightNo || '—'}`}
                  </span>
                  <button
                    onClick={() => removeFlight(f._key)}
                    className="text-red-400 hover:text-red-600 flex items-center gap-1 text-xs"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {f._isNew ? 'Remove' : 'Delete'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="form-label">Flight No *</label>
                    <input className="form-input font-mono" placeholder="e.g. VN123"
                      value={f.flightNo}
                      onChange={e => updateFlight(f._key, 'flightNo', e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label">Date *</label>
                    <input type="date" className="form-input"
                      value={f.date}
                      onChange={e => updateFlight(f._key, 'date', e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label">From Airport *</label>
                    <input className="form-input uppercase" placeholder="e.g. CMB"
                      value={f.fromApt}
                      onChange={e => updateFlight(f._key, 'fromApt', e.target.value.toUpperCase())} />
                  </div>
                  <div>
                    <label className="form-label">Departure Time *</label>
                    <input className="form-input" placeholder="e.g. 08:30"
                      value={f.depTime}
                      onChange={e => updateFlight(f._key, 'depTime', e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label">To Airport *</label>
                    <input className="form-input uppercase" placeholder="e.g. HAN"
                      value={f.toApt}
                      onChange={e => updateFlight(f._key, 'toApt', e.target.value.toUpperCase())} />
                  </div>
                  <div>
                    <label className="form-label">Arrival Time *</label>
                    <input className="form-input" placeholder="e.g. 14:45"
                      value={f.arrTime}
                      onChange={e => updateFlight(f._key, 'arrTime', e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label">Airline</label>
                    <input className="form-input" placeholder="e.g. Vietnam Airlines"
                      value={f.airline}
                      onChange={e => updateFlight(f._key, 'airline', e.target.value)} />
                  </div>
                  <div>
                    <label className="form-label">Notes</label>
                    <input className="form-input" placeholder="e.g. Rescheduled due to cancellation"
                      value={f.notes}
                      onChange={e => updateFlight(f._key, 'notes', e.target.value)} />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <button
            onClick={addNewFlight}
            className="w-full flex items-center justify-center gap-2 py-2.5 border-2 border-dashed border-slate-300 rounded-xl text-sm text-slate-500 hover:border-brand-400 hover:text-brand-600 transition-colors"
          >
            <Plus className="w-4 h-4" /> Add Replacement Flight
          </button>
        </div>
      </Modal>

      <FlightRestoreModal
        bookingRef={ref}
        open={flightRestoreOpen}
        onClose={() => setFlightRestoreOpen(false)}
        onRestored={() => { load() }}
      />

      {/* ── AI Auto-fill popups (Passengers · Flights · Accommodation) ─── */}
      <AiAutofillModal<ExtractedPassenger>
        open={aiPassengerOpen}
        onClose={() => setAiPassengerOpen(false)}
        title="AI Passenger Auto-fill"
        description="Upload a passenger list, passport or ticket image/PDF, or paste passenger text — AI reads it, corrects it, and fills the passengers for you."
        endpoint={`/api/bookings/${ref}/passengers/extract`}
        resultKey="passengers"
        itemNoun="passenger"
        pastePlaceholder={'Paste passenger details, e.g.\n1. Mr Chandilya Gogoi — Adult, IND, P1234567\n2. Ms Rhea Gogoi — Child, age 9'}
        onApply={applyExtractedPassengers}
        renderItem={(p) => (
          <>
            <div className="flex items-center justify-between">
              <span className="text-cyan-200 font-bold">{p.name || 'Passenger'}</span>
              <span className="text-slate-500 text-xs">{p.type || 'ADULT'}{p.age ? ` · ${p.age}y` : ''}</span>
            </div>
            <p className="text-slate-400 text-xs mt-1">
              {[p.passport, p.nationality, p.contact].filter(Boolean).join(' · ') || 'No passport / nationality read'}
            </p>
          </>
        )}
      />

      <AiAutofillModal<ExtractedFlight>
        open={aiFlightOpen}
        onClose={() => setAiFlightOpen(false)}
        title="AI Flight Auto-fill"
        description="Upload a ticket/itinerary image or PDF, or paste flight text — AI reads it, corrects it, and fills the flights for you."
        endpoint={`/api/bookings/${ref}/flights/extract`}
        resultKey="flights"
        itemNoun="flight"
        pastePlaceholder={'Paste flight details, e.g.\n6E 1631  02 Sep  CCU 14:10 → HAN 18:35\nIndiGo, Terminal 2'}
        onApply={applyExtractedFlights}
        onPickFromDrive={() => setFlightDrivePickerOpen(true)}
        renderItem={(f) => (
          <>
            <div className="flex items-center justify-between">
              <span className="text-cyan-200 font-bold">{f.flightNo || 'Flight'}</span>
              <span className="text-slate-500 text-xs">{f.date}</span>
            </div>
            <div className="flex items-center gap-2 mt-1 text-white">
              <span className="font-bold">{f.fromApt || '—'}</span>
              <span className="text-slate-500 text-xs">{f.depTime}</span>
              <Plane className="w-3.5 h-3.5 text-cyan-400/60" />
              <span className="text-slate-500 text-xs">{f.arrTime}</span>
              <span className="font-bold">{f.toApt || '—'}</span>
              {f.airline && <span className="ml-auto text-slate-500 text-xs">{f.airline}</span>}
            </div>
          </>
        )}
      />

      <AiAutofillModal<ExtractedAccommodation>
        open={aiAccomOpen}
        onClose={() => setAiAccomOpen(false)}
        title="AI Hotel Auto-fill"
        description="Upload a hotel voucher or itinerary image/PDF, or paste hotel text — AI reads it, corrects it, and fills the accommodation for you."
        endpoint={`/api/bookings/${ref}/accommodations/extract`}
        resultKey="accommodations"
        itemNoun="hotel"
        pastePlaceholder={'Paste hotel details, e.g.\nThe Lapis Hotel, Hanoi\n02 Sep 2026 → 03 Sep 2026 · Deluxe Twin · BB'}
        onApply={applyExtractedAccommodations}
        renderItem={(a) => (
          <>
            <div className="flex items-center justify-between">
              <span className="text-cyan-200 font-bold">{a.hotel || 'Hotel'}</span>
              <span className="text-slate-500 text-xs">{a.city}</span>
            </div>
            <p className="text-white text-xs mt-1">{a.checkIn || '—'} → {a.checkOut || '—'}</p>
            {(a.roomType || a.mealType) && (
              <p className="text-slate-400 text-xs mt-0.5">{[a.roomType, a.mealType].filter(Boolean).join(' · ')}</p>
            )}
          </>
        )}
      />

      {/* CloudFilePicker for flight scan from OneDrive */}
      <CloudFilePicker
        open={flightDrivePickerOpen}
        onClose={() => setFlightDrivePickerOpen(false)}
        bookingRef={ref}
        filterExtensions={['.jpg', '.jpeg', '.png', '.webp', '.pdf']}
        title="Pick Flight File from OneDrive"
        selectLabel="Extract Flights"
        onSelect={(file) => handleFlightDriveFileSelected(file)}
      />

      {/* ── WhatsApp modal ────────────────────────────────────────────── */}
      <Modal
        open={waModal}
        onClose={() => setWaModal(false)}
        title="Send via WhatsApp"
        footer={
          <>
            <Button variant="secondary" onClick={() => setWaModal(false)}>Cancel</Button>
            <Button
              loading={waSending}
              icon={<Send className="w-4 h-4" />}
              onClick={sendWhatsApp}
              className="bg-green-600 hover:bg-green-700 text-white border-green-700"
            >
              {waSending
                ? 'Sending…'
                : waPdfType === 'full'
                  ? 'Send Full Details + Vouchers'
                  : 'Send Tour Confirmation'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">

          {/* Queued-confirmation indicator — messages waiting for the customer
              to reply so their 24h window opens. */}
          {waQueue.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-500 flex-shrink-0" />
                <p className="text-xs font-semibold text-amber-800">
                  {waQueue.length} {waQueue.length === 1 ? 'message is' : 'messages are'} in the queue — waiting for the customer to reply
                </p>
              </div>
              {waQueue.map(q => (
                <div key={q.id} className="flex items-center justify-between gap-2 rounded bg-white/70 border border-amber-200 px-2 py-1.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-amber-900 truncate">
                      {q.pdfType === 'full' ? 'Full Details + Vouchers' : q.pdfType === 'confirmation' ? 'Tour Confirmation' : 'Message'}
                      {q.pdfType ? ` (${q.fileFormat === 'word' ? 'Word' : 'PDF'})` : ''} · {q.phone}
                    </p>
                    <p className="text-[10px] text-amber-600">
                      Queued {new Date(q.queuedAt).toLocaleString()}{q.queuedBy ? ` · by ${q.queuedBy}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => cancelWaQueued(q.id)}
                    className="text-[11px] font-semibold text-red-600 hover:text-red-700 flex-shrink-0"
                  >
                    Cancel
                  </button>
                </div>
              ))}
              <p className="text-[10px] text-amber-600 leading-relaxed">
                These send automatically the moment the customer messages back. You can cancel any that are no longer needed.
              </p>
            </div>
          )}

          {/* PDF Type Selector */}
          <div>
            <label className="form-label mb-1">Select Message Type</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => switchWaPdfType('confirmation')}
                className={`flex flex-col items-start gap-1 rounded-lg border-2 p-3 text-left transition-all ${
                  waPdfType === 'confirmation'
                    ? 'border-green-500 bg-green-50'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <span className={`text-xs font-bold uppercase tracking-wide ${waPdfType === 'confirmation' ? 'text-green-700' : 'text-slate-500'}`}>
                  Send 1 · T-7
                </span>
                <span className="text-sm font-semibold text-slate-800">Tour Confirmation</span>
                {daysUntil > 0 && (() => { const info = getAutoSendInfo(daysUntil, 7); return (
                  <span className={`text-[10px] font-semibold ${info.urgent ? 'text-red-500' : 'text-slate-400'}`}>
                    {info.label}
                  </span>
                )})()}
                <span className="text-xs text-slate-500 leading-relaxed">
                  Booking summary · Passengers · Accommodation · Itinerary · Tour Agenda · T&C
                </span>
              </button>

              <button
                type="button"
                onClick={() => switchWaPdfType('full')}
                className={`flex flex-col items-start gap-1 rounded-lg border-2 p-3 text-left transition-all ${
                  waPdfType === 'full'
                    ? 'border-green-500 bg-green-50'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <span className={`text-xs font-bold uppercase tracking-wide ${waPdfType === 'full' ? 'text-green-700' : 'text-slate-500'}`}>
                  Send 2 · T-3
                </span>
                <span className="text-sm font-semibold text-slate-800">Full Details + Vouchers</span>
                {daysUntil > 0 && (() => { const info = getAutoSendInfo(daysUntil, 3); return (
                  <span className={`text-[10px] font-semibold ${info.urgent ? 'text-red-500' : 'text-slate-400'}`}>
                    {info.label}
                  </span>
                )})()}
                <span className="text-xs text-slate-500 leading-relaxed">
                  All of Send 1 + Drivers · Tickets & voucher receipts (each on own page)
                </span>
              </button>
            </div>
          </div>

          {/* Test mode banner */}
          {testMode && (
            <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2">
              <FlaskConical className="w-4 h-4 text-amber-500 flex-shrink-0" />
              <p className="text-xs text-amber-700 font-medium">
                Test mode — sending to <strong>{testSettings.testWhatsapp}</strong> instead of real customer number.
              </p>
            </div>
          )}

          {/* Phone */}
          <div>
            <label className="form-label">Client WhatsApp / Phone Number *</label>
            {!testMode && availablePhones.length > 0 && (
              <select
                className="form-select mb-2"
                value=""
                onChange={e => { if (e.target.value) setWaPhone(e.target.value) }}
              >
                <option value="">— select from booking —</option>
                {availablePhones.map((opt, i) => (
                  <option key={i} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            )}
            <input
              type="tel"
              className="form-input"
              placeholder="e.g. 94771234567 (with country code, no +)"
              value={waPhone}
              onChange={e => setWaPhone(e.target.value)}
            />
          </div>

          {/* How this delivers. A PDF rides the approved template and lands cold.
              Meta carries only a PDF in a template header, so Word (and a bare
              message) needs the 24h window — when it is shut we send the approved
              opener template and queue the file for the customer's reply. */}
          <div className={`rounded-lg border px-3 py-2.5 ${waAttachPdf && waFileFormat === 'pdf' ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'}`}>
            {waAttachPdf && waFileFormat === 'pdf' ? (
              <p className="text-xs text-green-800 leading-relaxed">
                <strong>Sends immediately.</strong> This goes out on the approved WhatsApp Business
                template <code className="font-mono">aahaas_booking_details</code> with the PDF attached, so it
                reaches the customer whether or not they have messaged us in the last 24 hours.
              </p>
            ) : (
              <p className="text-xs text-amber-800 leading-relaxed">
                <strong>{waAttachPdf ? 'Word files' : 'Messages with no attachment'} can&apos;t use the template.</strong>{' '}
                WhatsApp only carries a PDF in a template attachment. If the customer has messaged us in the last
                24 hours this sends right away; if not, we send them the approved reply-request template and hold
                the {waAttachPdf ? 'Word file' : 'message'} in the queue — it goes out automatically the moment
                they message back. {waAttachPdf ? 'Switch the format to PDF' : 'Attach the PDF'} to reach them
                instantly instead.
              </p>
            )}
          </div>

          {/* Message. On the template path the body is fixed at approval time —
              the desk writes one line ({{6}}) and previews the rest. */}
          {waAttachPdf && waFileFormat === 'pdf' ? (
            <div className="space-y-2">
              <div>
                <label className="form-label">Your note to the customer (optional)</label>
                <input
                  type="text"
                  className="form-input"
                  maxLength={280}
                  placeholder="e.g. Your airport pickup is confirmed — the driver will call you on arrival."
                  value={waNote}
                  onChange={e => setWaNote(e.target.value.replace(/[\r\n\t]+/g, ' '))}
                />
                <p className="text-xs text-slate-400 mt-1">
                  One line, inside the approved template. Everything else is filled from the booking.
                </p>
              </div>
              <div>
                <label className="form-label">Message the customer receives</label>
                <pre className="form-textarea font-mono text-xs whitespace-pre-wrap bg-slate-50 text-slate-600 max-h-64 overflow-y-auto">
                  {waTemplatePreview()}
                </pre>
              </div>
            </div>
          ) : (
            <div>
              <label className="form-label">Message</label>
              <textarea
                className="form-textarea font-mono text-xs"
                rows={13}
                value={waMessage}
                onChange={e => setWaMessage(e.target.value)}
              />
            </div>
          )}

          {/* Attachment toggle + file format */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="w-4 h-4 rounded accent-green-600"
                checked={waAttachPdf}
                onChange={e => setWaAttachPdf(e.target.checked)}
              />
              <span className="text-sm text-slate-700">
                Attach {waFileFormat === 'word' ? 'Word file' : 'PDF'}&nbsp;
                <span className="text-slate-400 text-xs">
                  ({waPdfType === 'full' ? 'Full Details & Vouchers' : 'Tour Confirmation'})
                </span>
              </span>
            </label>

            {waAttachPdf && (
              <div className="flex gap-1 p-0.5 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setWaFileFormat('pdf')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${waFileFormat === 'pdf' ? 'bg-white shadow-sm text-rose-600' : 'text-slate-500 hover:text-slate-700'}`}
                >
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() => setWaFileFormat('word')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${waFileFormat === 'word' ? 'bg-white shadow-sm text-blue-600' : 'text-slate-500 hover:text-slate-700'}`}
                >
                  Word
                </button>
              </div>
            )}
          </div>

          {/* Phone number hint */}
          <p className="text-xs text-slate-400 mt-1">Include country code without + (e.g. 94 = Sri Lanka · 91 = India · 61 = Australia)</p>

          {/* Info bar */}
          <div className="text-xs text-slate-400 bg-slate-50 rounded-lg p-3 border border-slate-100 space-y-1">
            <div>
              Booking: <strong>{ref}</strong> · Lead:{' '}
              <strong>{(booking.passengers ?? []).find((p: { isLead: boolean; name: string }) => p.isLead)?.name ?? (booking.passengers?.[0]?.name ?? '—')}</strong>
            </div>
            {(booking.contactEmail || booking.agentEmail) && (
              <div className="flex items-center gap-1.5">
                <Mail className="w-3 h-3" />
                <span>Email:</span>{' '}
                <a
                  href={`mailto:${(booking.contactEmail ?? booking.agentEmail) as string}`}
                  className="text-brand-500 hover:underline"
                >
                  {(booking.contactEmail ?? booking.agentEmail) as string}
                </a>
              </div>
            )}
            {waPdfType === 'full' && (
              <div className="text-amber-600">· Ticket images will be embedded in the PDF</div>
            )}
          </div>
        </div>
      </Modal>

      {/* ── WhatsApp mini chat widget ─────────────────────────────────── */}
      {['TE_USER', 'BT_USER', 'GT_VN_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) && (
        <WhatsAppMiniChat bookingRef={ref} booking={booking} />
      )}

      {/* ── Driver Brief deck ─────────────────────────────────────────── */}
      <DriverBriefModal
        bookingRef={ref}
        open={driverBriefOpen}
        onClose={() => setDriverBriefOpen(false)}
        onCompleted={load}
      />

      {/* ── Mail Box ──────────────────────────────────────────────────── */}
      {mailBoxOpen && (
        <MailBoxModal
          open={mailBoxOpen}
          onClose={() => setMailBoxOpen(false)}
          bookingRef={ref}
          canManage={canManageMailbox(role)}
        />
      )}

      {/* ── Vietnam Check List ─────────────────────────────────────────── */}
      {checklistOpen && (
        <VnChecklistModal
          open={checklistOpen}
          bookingRef={ref}
          role={role}
          onClose={() => setChecklistOpen(false)}
        />
      )}

      {/* ── AI Calls & Feedback modal ──────────────────────────────────── */}
      {aiCallsModal && (
        <AICallsFeedbackModal
          open={aiCallsModal}
          onClose={() => setAiCallsModal(false)}
          bookingRef={ref}
          bookingInfo={{
            agentEmail:     booking.agentEmail   as string | null,
            contactEmail:   booking.contactEmail as string | null,
            agent:          booking.agent        as string | null,
            arrivalDate:    booking.arrivalDate  ? String(booking.arrivalDate) : null,
            departureDate:  booking.departureDate ? String(booking.departureDate) : null,
          }}
          testMode={testMode}
          testEmail1={testSettings.testEmail1}
          testEmail2={testSettings.testEmail2}
        />
      )}

      {/* ── Switch version confirm modal ──────────────────────────────── */}
      <Modal
        open={restoreTarget !== null}
        onClose={() => !restoringVersion && setRestoreTarget(null)}
        title={`Switch to version V${restoreTarget ?? ''}?`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRestoreTarget(null)} disabled={restoringVersion}>Cancel</Button>
            <Button
              loading={restoringVersion}
              icon={<RotateCcw className="w-4 h-4" />}
              onClick={() => restoreTarget !== null && restoreVersion(restoreTarget)}
              className="bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-700"
            >
              {restoringVersion ? 'Switching…' : `Switch to V${restoreTarget ?? ''}`}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-600">
          <p>
            This will make <span className="font-semibold">V{restoreTarget}</span> the active version. The booking details,
            passengers, flights, hotels, itinerary and agenda will be rebuilt from that version.
          </p>
          <p className="bg-amber-50 border border-amber-200 text-amber-700 rounded-lg px-3 py-2">
            Any driver/vehicle assignments on the current agenda may be lost. P&amp;L, tickets and payments are not affected.
            You can switch back to another version at any time.
          </p>
        </div>
      </Modal>

      {/* ── Send Email modal ───────────────────────────────────────────── */}
      <Modal
        open={emailModal}
        onClose={() => setEmailModal(false)}
        title="Send Confirmation Email"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEmailModal(false)}>Cancel</Button>
            <Button
              loading={emailSending}
              icon={<Send className="w-4 h-4" />}
              onClick={sendEmail}
              className="bg-blue-600 hover:bg-blue-700 text-white border-blue-700"
            >
              {emailSending ? 'Sending…' : 'Send Email'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">

          {/* Test mode banner */}
          {testMode && (
            <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5">
              <FlaskConical className="w-4 h-4 text-amber-500 flex-shrink-0" />
              <div className="text-xs text-amber-700">
                <p className="font-semibold">Test Mode Active</p>
                <p>Email will be redirected to test addresses regardless of values below.</p>
              </div>
            </div>
          )}

          {/* To */}
          <div>
            <label className="form-label">To (Agent Email)</label>
            {!testMode && availableEmails.length > 1 && (
              <select
                className="form-select mb-2"
                value={emailTo}
                onChange={e => setEmailTo(e.target.value)}
              >
                <option value="">— select email —</option>
                {availableEmails.map((opt, i) => (
                  <option key={i} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            )}
            <div className="flex items-center gap-2 form-input bg-slate-50 text-slate-600 text-sm">
              <Mail className="w-4 h-4 text-slate-400 flex-shrink-0" />
              <span className="truncate">{testMode ? testSettings.testEmail1 : (emailTo || '— not set —')}</span>
              {testMode && <span className="ml-auto text-amber-500 text-xs font-medium flex-shrink-0">test</span>}
            </div>
            {!testMode && !emailTo && (
              <p className="text-xs text-red-500 mt-1">No agent email found in booking. Add it to the booking first.</p>
            )}
          </div>

          {/* CC */}
          <div>
            <label className="form-label">CC (extracted from booking)</label>
            {testMode ? (
              <div className="flex items-center gap-2 form-input bg-slate-50 text-slate-600 text-sm">
                <Mail className="w-4 h-4 text-slate-400 flex-shrink-0" />
                <span className="truncate">{testSettings.testEmail2}</span>
                <span className="ml-auto text-amber-500 text-xs font-medium flex-shrink-0">test</span>
              </div>
            ) : (
              <div className="space-y-1.5">
                {emailCc.length === 0 ? (
                  <p className="text-xs text-slate-400 italic px-1">No additional email addresses found in booking</p>
                ) : (
                  emailCc.map((addr, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <div className="flex-1 flex items-center gap-2 form-input bg-slate-50 text-slate-600 text-sm py-1.5">
                        <Mail className="w-4 h-4 text-slate-400 flex-shrink-0" />
                        <span className="truncate">{addr}</span>
                      </div>
                      <button
                        onClick={() => setEmailCc(prev => prev.filter((_, idx) => idx !== i))}
                        className="text-slate-400 hover:text-red-500 flex-shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
                <button
                  onClick={() => {
                    const email = prompt('Enter email address to add to CC:')
                    if (email && email.includes('@')) setEmailCc(prev => [...prev, email.trim()])
                  }}
                  className="flex items-center gap-1.5 text-xs text-brand-600 hover:text-brand-700 mt-1"
                >
                  <Plus className="w-3 h-3" /> Add CC address
                </button>
              </div>
            )}
          </div>

          {/* Booking info */}
          <div className="text-xs text-slate-400 bg-slate-50 rounded-lg p-3 border border-slate-100 space-y-1">
            <div>Booking: <strong>{ref}</strong></div>
            <div>The PDF confirmation will be generated and attached automatically.</div>
            {booking.agent && <div>Agent: <strong>{booking.agent as string}</strong></div>}
          </div>
        </div>
      </Modal>

      {/* ── Edit Contact Info Modal ──────────────────────────────────── */}
      <Modal
        open={editContactModal}
        onClose={() => setEditContactModal(false)}
        title="Edit Contact Information"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditContactModal(false)}>Cancel</Button>
            <Button loading={savingContact} onClick={saveContactEdits}>Save Changes</Button>
          </>
        }
      >
        <div className="space-y-5">
          <p className="text-xs text-slate-500 bg-blue-50 border border-blue-100 rounded-lg px-3 py-2">
            Update the stored contact details for this booking. Saved numbers will appear as defaults in WhatsApp and Email send dialogs.
          </p>
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Agent Contact</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="form-label">Agent Email</label>
                <input className="form-input" type="email" placeholder="agent@example.com"
                  value={contactForm.agentEmail}
                  onChange={e => setContactForm(f => ({ ...f, agentEmail: e.target.value }))} />
              </div>
              <div>
                <label className="form-label">Agent Phone</label>
                <IntlPhoneInput kind="phone" hint={agentPhoneHint} compact
                  value={contactForm.agentPhone}
                  onChange={v => setContactForm(f => ({ ...f, agentPhone: v }))} />
              </div>
              <div>
                <label className="form-label">Agent WhatsApp</label>
                <IntlPhoneInput kind="whatsapp" hint={agentPhoneHint} compact
                  value={contactForm.agentWhatsapp}
                  onChange={v => setContactForm(f => ({ ...f, agentWhatsapp: v }))} />
              </div>
            </div>
          </div>
          <div className="border-t border-slate-100 pt-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Customer / Guest Contact</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="form-label">Customer Email</label>
                <input className="form-input" type="email" placeholder="customer@example.com"
                  value={contactForm.contactEmail}
                  onChange={e => setContactForm(f => ({ ...f, contactEmail: e.target.value }))} />
              </div>
              <div>
                <label className="form-label">Customer Phone</label>
                <IntlPhoneInput kind="phone" hint={guestPhoneHint} compact
                  value={contactForm.contactPhone}
                  onChange={v => setContactForm(f => ({ ...f, contactPhone: v }))} />
              </div>
              <div>
                <label className="form-label">Customer WhatsApp</label>
                <IntlPhoneInput kind="whatsapp" hint={guestPhoneHint} compact
                  value={contactForm.contactWhatsapp}
                  onChange={v => setContactForm(f => ({ ...f, contactWhatsapp: v }))} />
              </div>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  )
}

// ─── Operation Checklist ──────────────────────────────────────────────────────

import { CheckCircle2, XCircle, MinusCircle } from 'lucide-react'
import { getCurrentStep } from '@/lib/state-machine'

interface OpChecklistProps {
  status: BookingStatus
  hasPnl: boolean
  extPnlLinked: boolean
  /** The booking's ticket rows — only `activated` and `status` are read. */
  tickets: { activated?: boolean | null; status?: string | null }[]
  agendaItems: { assignment?: { id?: string; driverName?: string | null; driverId?: string | null } | null }[]
  /** Accommodation-only file — the checklist collapses to what it actually owns. */
  hotelOnly?: boolean
  /** How many stays are loaded; a Hotel Only booking with none is not started. */
  accommodationCount?: number
  /** Air-tickets-only file — the mirror of Hotel Only. */
  flightOnly?: boolean
  /** How many flights are loaded; a Flight Only booking with none is not started. */
  flightCount?: number
  /** QC1 / QC2 from the Trip Journey; null (not loaded) falls back to the status. */
  journeyQc?: { qc1: boolean; qc2: boolean } | null
}

interface ChecklistItem {
  /** A function when the rung renames itself as it progresses. */
  label: string | ((p: OpChecklistProps) => string)
  key: string
  icon: string
  done: (p: OpChecklistProps) => boolean
  active: (p: OpChecklistProps) => boolean
  /** Small progress counter shown on the rung, e.g. "2/5". */
  counter?: (p: OpChecklistProps) => string | null
  link?: string
}

/**
 * Ticket progress, counted exactly as the Tickets & Vouchers page counts it.
 *
 * Ticket rows are created automatically as DRAFT placeholders the moment a
 * P&L lands (upload, OneDrive, mailbox, B2C placement) — one per ticketable
 * P&L line. So "a ticket exists" only means "a ticket is needed"; it is not
 * progress. Progress is: GT activates each needed ticket, then each activated
 * ticket is purchased (status PURCHASED / PAID).
 */
function ticketProgress(p: OpChecklistProps) {
  const total     = p.tickets.length
  const activated = p.tickets.filter(t => t.activated === true)
  const issued    = activated.filter(t => t.status === 'PURCHASED' || t.status === 'PAID').length
  return {
    total,
    activated:    activated.length,
    issued,
    allActivated: total > 0 && activated.length === total,
    allIssued:    total > 0 && activated.length === total && issued === total,
  }
}

/**
 * The Hotel Only checklist.
 *
 * Ten rungs of an operation this file does not have would read as permanently
 * 4/10 complete, which is worse than useless — it makes a finished booking look
 * abandoned. So the checklist collapses to the five things that are genuinely
 * still owed, and the waived modules are shown separately, greyed, so nobody
 * wonders whether they were forgotten.
 */
const HOTEL_ONLY_CHECKLIST: ChecklistItem[] = [
  {
    label:  'Booking Confirmed',
    key:    'ho-confirmed',
    icon:   '✅',
    done:   p => getCurrentStep(p.status) > 2,
    active: p => getCurrentStep(p.status) <= 2,
  },
  {
    label:  'Hotels Loaded',
    key:    'ho-hotels',
    icon:   '🏨',
    done:   p => (p.accommodationCount ?? 0) > 0,
    active: p => (p.accommodationCount ?? 0) === 0,
  },
  {
    label:  'P&L Added',
    key:    'ho-pnl',
    icon:   '📊',
    done:   p => p.hasPnl || p.extPnlLinked,
    active: p => !(p.hasPnl || p.extPnlLinked) && getCurrentStep(p.status) >= 5,
  },
  {
    label:  'Hotel Reconfirmed',
    key:    'ho-recon',
    icon:   '📞',
    // Sourced from the Pre-checking panel further down the page rather than
    // duplicated here; the rung turns green once the file is operationally live.
    done:   p => getCurrentStep(p.status) >= 12,
    active: p => getCurrentStep(p.status) >= 6 && getCurrentStep(p.status) < 12,
  },
  {
    label:  'Voucher Sent to Customer',
    key:    'ho-msg',
    icon:   '💬',
    done:   p => getCurrentStep(p.status) >= 14,
    active: p => getCurrentStep(p.status) >= 12 && getCurrentStep(p.status) < 14,
  },
  {
    label:  'Completed',
    key:    'ho-completed',
    icon:   '🏁',
    done:   p => p.status === 'COMPLETED',
    active: p => p.status === 'FEEDBACK_DONE',
  },
]

const CHECKLIST: ChecklistItem[] = [
  {
    label:  'Need Review by TE Team',
    key:    'te-review',
    icon:   '🧑‍✈️',
    done:   p => getCurrentStep(p.status) > 3,
    active: p => p.status === 'GT_REVIEW',
  },
  {
    label:  'Client Verified',
    key:    'gt-verified',
    icon:   '✅',
    done:   p => getCurrentStep(p.status) > 4,
    active: p => p.status === 'GT_VERIFIED',
  },
  {
    label:  'P&L Added',
    key:    'pnl',
    icon:   '📊',
    // Green as soon as an internal P&L exists OR an Accounts (external) PNL is linked.
    done:   p => p.hasPnl || p.extPnlLinked,
    active: p => !(p.hasPnl || p.extPnlLinked) && getCurrentStep(p.status) >= 5,
  },
  {
    label:  'Driver Allocated',
    key:    'driver',
    icon:   '🚗',
    done:   p => getCurrentStep(p.status) >= 10
                 || p.agendaItems.some(item => item.assignment != null && (item.assignment.driverId != null || item.assignment.driverName != null)),
    active: p => {
      const hasDrivers = p.agendaItems.some(item => item.assignment != null && (item.assignment.driverId != null || item.assignment.driverName != null))
      return !hasDrivers && getCurrentStep(p.status) >= 8 && getCurrentStep(p.status) < 10
    },
  },
  {
    label:  'QC1 Pass',
    key:    'qc1',
    icon:   '🛡️',
    done:   p => p.journeyQc ? p.journeyQc.qc1 : getCurrentStep(p.status) >= 11,
    active: p => p.journeyQc ? !p.journeyQc.qc1 : p.status === 'DRIVER_ALLOCATED',
  },
  {
    // Two phases on one rung: "Tickets Activated" (n/total activated by GT)
    // until every needed ticket is activated, then "Tickets Issued"
    // (n/total purchased). Green only when every needed ticket is issued.
    // Auto-created DRAFT placeholders no longer tick it.
    label:  p => {
      const t = ticketProgress(p)
      return t.allActivated ? 'Tickets Issued' : 'Tickets Activated'
    },
    key:    'tickets',
    icon:   '🎫',
    done:   p => {
      const t = ticketProgress(p)
      // No tickets on the file: nothing to issue, so it follows the status.
      if (t.total === 0) return getCurrentStep(p.status) >= 12
      return t.allIssued
    },
    active: p => {
      const t = ticketProgress(p)
      // Its own stage, or purchasing has started. Not merely "tickets exist":
      // placeholders appear at intake and some paths default them to activated.
      return p.status === 'QC1_PASS' || t.issued > 0
    },
    counter: p => {
      const t = ticketProgress(p)
      if (t.total === 0) return null
      return t.allActivated ? `${t.issued}/${t.total}` : `${t.activated}/${t.total}`
    },
  },
  {
    label:  'QC2 Pass',
    key:    'qc2',
    icon:   '🔍',
    done:   p => p.journeyQc ? p.journeyQc.qc2 : getCurrentStep(p.status) >= 13,
    active: p => p.journeyQc ? !p.journeyQc.qc2 : p.status === 'TICKETS_ISSUED',
  },
  {
    label:  'Message Sent to Customer',
    key:    'msg',
    icon:   '💬',
    done:   p => getCurrentStep(p.status) >= 14,
    active: p => p.status === 'QC2_PASS',
  },
  {
    label:  'Feedback Done',
    key:    'feedback',
    icon:   '⭐',
    done:   p => getCurrentStep(p.status) >= 15,
    active: p => p.status === 'MSG_SENT_CUSTOMER',
  },
  {
    label:  'Completed',
    key:    'completed',
    icon:   '🏁',
    done:   p => p.status === 'COMPLETED',
    active: p => p.status === 'FEEDBACK_DONE',
  },
]

/**
 * The Flight Only checklist — the Hotel Only idea for an air-tickets-only file:
 * only what is genuinely still owed, with the waived modules listed separately.
 */
const FLIGHT_ONLY_CHECKLIST: ChecklistItem[] = [
  {
    label:  'Booking Confirmed',
    key:    'fo-confirmed',
    icon:   '✅',
    done:   p => getCurrentStep(p.status) > 2,
    active: p => getCurrentStep(p.status) <= 2,
  },
  {
    label:  'Flights Loaded',
    key:    'fo-flights',
    icon:   '✈️',
    done:   p => (p.flightCount ?? 0) > 0,
    active: p => (p.flightCount ?? 0) === 0,
  },
  {
    label:  'P&L Added',
    key:    'fo-pnl',
    icon:   '📊',
    done:   p => p.hasPnl || p.extPnlLinked,
    active: p => !(p.hasPnl || p.extPnlLinked) && getCurrentStep(p.status) >= 5,
  },
  {
    label:  'E-tickets Sent to Customer',
    key:    'fo-msg',
    icon:   '💬',
    done:   p => getCurrentStep(p.status) >= 14,
    active: p => getCurrentStep(p.status) >= 6 && getCurrentStep(p.status) < 14,
  },
  {
    label:  'Completed',
    key:    'fo-completed',
    icon:   '🏁',
    done:   p => p.status === 'COMPLETED',
    active: p => p.status === 'FEEDBACK_DONE',
  },
]

function OperationChecklist(props: OpChecklistProps) {
  const flightOnly = props.flightOnly === true
  // `hotelOnly` drives the amber "reduced checklist" styling for both marks.
  const hotelOnly = props.hotelOnly === true || flightOnly
  const list = flightOnly ? FLIGHT_ONLY_CHECKLIST : hotelOnly ? HOTEL_ONLY_CHECKLIST : CHECKLIST
  const waivedList = flightOnly ? FLIGHT_ONLY_WAIVED : HOTEL_ONLY_WAIVED
  const doneCount = list.filter(c => c.done(props)).length

  return (
    <div className="mt-5 pt-5 border-t border-slate-100">
      <div className="flex items-center justify-between mb-3">
        <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-2">
          Operation Checklist
          {hotelOnly && (
            <span className={`normal-case tracking-normal text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${
              flightOnly ? 'bg-sky-100 text-sky-800 border-sky-200' : 'bg-amber-100 text-amber-800 border-amber-200'
            }`}>
              {flightOnly ? 'Flight Only' : 'Hotel Only'}
            </span>
          )}
        </h4>
        <span className="text-xs font-semibold text-slate-500">
          {doneCount} / {list.length} complete
        </span>
      </div>

      {/* Progress bar */}
      <div className="w-full bg-slate-100 rounded-full h-1.5 mb-4 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${flightOnly ? 'bg-sky-500' : hotelOnly ? 'bg-amber-500' : 'bg-brand-500'}`}
          style={{ width: `${(doneCount / list.length) * 100}%` }}
        />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {list.map(c => {
          const done    = c.done(props)
          const active  = !done && c.active(props)
          const label   = typeof c.label === 'function' ? c.label(props) : c.label
          const counter = c.counter?.(props) ?? null

          return (
            <div
              key={c.key}
              title={counter ? `${label}: ${counter}` : undefined}
              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-medium transition-all ${
                done
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : active
                    ? 'bg-amber-50 border-amber-300 text-amber-700 ring-1 ring-amber-300 ring-offset-1'
                    : 'bg-slate-50 border-slate-200 text-slate-400'
              }`}
            >
              <span className="text-base leading-none flex-shrink-0">{c.icon}</span>
              <span className="leading-tight flex-1 min-w-0">{label}</span>
              {counter && (
                <span
                  className={`flex-shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                    done
                      ? 'bg-emerald-100 text-emerald-700'
                      : active
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {counter}
                </span>
              )}
              {done ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
              ) : active ? (
                <MinusCircle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 animate-pulse" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-slate-300 flex-shrink-0" />
              )}
            </div>
          )
        })}
      </div>

      {/* What Hotel Only dropped. Shown rather than silently absent, so a reader
          can tell a waived rung from one nobody has got to yet. */}
      {hotelOnly && (
        <div className="mt-3 pt-3 border-t border-dashed border-slate-200">
          <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
            Waived on this booking
          </p>
          <div className="flex flex-wrap gap-1.5">
            {waivedList.map(m => (
              <span
                key={m.key}
                title={m.why}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-400 line-through decoration-slate-300"
              >
                <span className="grayscale opacity-60 no-underline">{m.icon}</span> {m.label}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * One labelled cluster of header buttons. Hides itself when this role has
 * nothing in it (the inner row renders no children → `:empty`).
 */
const ACTION_TONES = {
  brand: { bar: 'from-amber-400 to-rose-500', label: 'text-amber-600', bg: 'bg-gradient-to-r from-amber-50/70 via-white to-white border-amber-100' },
  slate: { bar: 'from-slate-400 to-slate-300', label: 'text-slate-500', bg: 'bg-gradient-to-r from-slate-50 via-white to-white border-slate-200/80' },
  green: { bar: 'from-[#25D366] to-teal-500', label: 'text-emerald-600', bg: 'bg-gradient-to-r from-emerald-50/70 via-white to-white border-emerald-100' },
} as const

function ActionGroup({ label, icon: Icon, tone, children }: {
  label: string
  icon: typeof Zap
  tone: keyof typeof ACTION_TONES
  children: React.ReactNode
}) {
  const t = ACTION_TONES[tone]
  return (
    <div data-tone={tone} className={`bk-action relative overflow-hidden rounded-xl border pl-3.5 pr-2.5 py-2 has-[>div:empty]:hidden ${t.bg}`}>
      <span aria-hidden className={`absolute left-0 inset-y-0 w-1 bg-gradient-to-b ${t.bar}`} />
      <p className={`bk-action-label mb-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] ${t.label}`}>
        <Icon className="w-3 h-3" /> {label}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  )
}
