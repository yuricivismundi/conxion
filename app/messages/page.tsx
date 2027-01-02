"use client";

import { EARLY_ACCESS_ENABLED, paidUpgradeHint } from "@/lib/billing/early-access";
import { perfMark } from "@/lib/perf";
import dynamic from "next/dynamic";
import { Suspense, type PointerEvent as ReactPointerEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import PullToRefreshIndicator from "@/components/PullToRefreshIndicator";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { usePinToVisualViewport } from "@/hooks/useVisualViewport";
import { useRouter, useSearchParams } from "next/navigation";
import Image, { type ImageLoaderProps } from "next/image";
import Link from "next/link";
import TeacherInquiryCard from "@/components/messages/TeacherInquiryCard";
import {
  SidebarAccordion,
  SidebarInfoRow,
  SidebarPersonCard,
  SidebarAvatarStrip,
  SidebarActionRow,
  type SidebarProfilePreview,
} from "@/components/messages/SidebarWidgets";
import Nav from "@/components/Nav";
import PendingRequestBanner from "@/components/requests/PendingRequestBanner";
import BookSessionModal from "@/components/teacher/BookSessionModal";
import ShareInquiryInfoModal from "@/components/teacher/ShareInquiryInfoModal";
import { supabase } from "@/lib/supabase/client";
import { getBillingAccountState } from "@/lib/billing/account-state";
import { getPlanLimits } from "@/lib/billing/limits";
import { fetchVisibleConnections } from "@/lib/connections/read-model";
import { mapGroupRows, type GroupChatMode, type GroupRecord } from "@/lib/groups/model";
import { fetchProfileMedia } from "@/lib/profile-media/read-model";
import type { ProfileMediaItem } from "@/lib/profile-media/types";
import { hasTeacherBadgeRole } from "@/lib/teacher-info/roles";
import { fetchTeacherInfoBlocks } from "@/lib/teacher-info/read-model";
import type { TeacherInfoBlock } from "@/lib/teacher-info/types";
import { canUseTeacherProfile } from "@/lib/teacher-profile/access";
import {
  ACTIVITY_TYPES,
  ACTIVITY_TYPE_ICONS,
  LINKED_MEMBER_ACTIVITY_TYPES,
  REFERENCE_CONTEXT_TAGS,
  activityTypeLabel,
  activityUsesDateRange,
  normalizeActivityType,
  normalizeReferenceContextTag,
  referenceContextLabel,
  type ActivityType,
  type ReferenceContextTag,
} from "@/lib/activities/types";
import {
  formatSleepingArrangement,
  normalizeHostingPreferredGuestGender,
  parseHostingSleepingArrangement,
  normalizeHostingSleepingArrangement,
  type HostingPreferredGuestGender,
  type HostingSleepingArrangement,
} from "@/lib/hosting/preferences";
import { isPaymentVerified } from "@/lib/verification";
import {
  SERVICE_INQUIRY_KIND_LABELS,
  type ServiceInquiryKind,
  type TeacherInquiryShareSnapshot,
} from "@/lib/service-inquiries/types";
import { fetchPendingPairConflict, fetchPendingPairConflictDetails } from "@/lib/requests/pending-pair-client";
import { fetchLinkedConnectionOptions, type LinkedMemberOption } from "@/lib/requests/linked-members";
import { travelIntentReasonLabel, tripJoinReasonLabel } from "@/lib/trips/join-reasons";
import {
  canPostToEventThread,
  eventThreadTabLabel,
  normalizeEventAccessType,
  normalizeEventChatMode,
  type EventAccessType,
  type EventChatMode,
} from "@/lib/events/access";
import {
  mapEventRows,
  pickEventFallbackHeroUrl,
  pickEventHeroUrl,
  type EventRecord,
} from "@/lib/events/model";
import { DismissibleBanner } from "@/components/DismissibleBanner";
import { formatShortDate as formatBookingShortDate, formatShortTime as formatBookingShortTime } from "@/lib/teacher-bookings";
import { signInHref } from "@/lib/auth/return-path";
import ConfirmationDialog from "@/components/ConfirmationDialog";
import { toUserMessage } from "@/lib/errors/user-message";

type ThreadKind = "connection" | "trip" | "direct" | "event" | "group";
type FilterTab = "all" | "active" | "pending" | "archived" | "created" | "past";
type InboxKindFilter = "all" | "connection" | "event" | "group" | "booking" | "service";
type MessagingState = "inactive" | "active" | "archived";

type ThreadContextTag =
  | "connection_request"
  | "hosting_request"
  | "trip_join_request"
  | "event_chat"
  | "regular_chat"
  | "activity"
  | "service_inquiry"
  | "teacher_booking";
type ThreadStatusTag =
  | "pending"
  | "accepted"
  | "declined"
  | "cancelled"
  | "active"
  | "completed"
  | "expired"
  | "info_shared"
  | "inquiry_followup_pending";

type ParsedThread = { kind: ThreadKind; id: string };

type ProfileRow = {
  user_id?: string;
  display_name?: string | null;
  avatar_url?: string | null;
  city?: string | null;
  country?: string | null;
};

type TripRow = {
  id?: string;
  destination_city?: string | null;
  destination_country?: string | null;
  start_date?: string | null;
  end_date?: string | null;
};

type ThreadRow = {
  threadId: string;
  dbThreadId: string | null;
  kind: ThreadKind;
  contextTag?: ThreadContextTag;
  statusTag?: ThreadStatusTag;
  hasPendingRequest?: boolean;
  hasAcceptedInteraction?: boolean;
  isRelationshipPending?: boolean;
  metaLabel?: string;
  title: string;
  subtitle: string;
  avatarUrl: string | null;
  preview: string;
  updatedAt: string;
  unreadCount: number;
  badge: string;
  otherUserId?: string | null;
  eventId?: string | null;
  groupId?: string | null;
  connectionId?: string | null;
  messagingState?: MessagingState;
  activatedAt?: string | null;
  activationCycleStart?: string | null;
  activationCycleEnd?: string | null;
  isHost?: boolean;
  requesterId?: string | null;
  recipientId?: string | null;
  hasBookingContext?: boolean;
  hasServiceContext?: boolean;
};

type ThreadDbRow = {
  id?: string;
  thread_type?: string;
  connection_id?: string | null;
  trip_id?: string | null;
  event_id?: string | null;
  group_id?: string | null;
  direct_user_low?: string | null;
  direct_user_high?: string | null;
  last_message_at?: string | null;
  created_at?: string | null;
};

type ThreadMessageDbRow = {
  id?: string;
  thread_id?: string;
  sender_id?: string;
  body?: string | null;
  message_type?: string | null;
  context_tag?: string | null;
  status_tag?: string | null;
  metadata?: unknown;
  created_at?: string;
};

type ComposeConnectionTarget = {
  connectionId: string;
  otherUserId: string;
  displayName: string;
  subtitle: string;
  avatarUrl: string | null;
};

type ComposeTripTarget = {
  tripId: string;
  displayName: string;
  subtitle: string;
  updatedAt: string;
};

type TripRequestRow = {
  id?: string;
  trip_id?: string;
  requester_id?: string;
  status?: string;
  decided_at?: string | null;
  updated_at?: string | null;
  created_at?: string;
};

type MessageItem = {
  id: string;
  senderId: string;
  body: string;
  createdAt: string;
  messageType?: "text" | "system" | "request";
  contextTag?: ThreadContextTag;
  statusTag?: ThreadStatusTag;
  metadata?: Record<string, unknown>;
  status?: "sending" | "sent" | "failed";
  localOnly?: boolean;
};

type MessageReactionDbRow = {
  message_id?: string;
  reactor_id?: string;
  emoji?: string;
};

type MessageReactionAggregate = {
  emoji: string;
  count: number;
  mine: boolean;
};

type ReplyTarget = {
  id: string;
  senderId: string;
  body: string;
  createdAt: string;
};

type ActiveThreadMeta = {
  kind: ThreadKind;
  contextTag?: ThreadContextTag;
  statusTag?: ThreadStatusTag;
  title: string;
  subtitle: string;
  avatarUrl: string | null;
  badge: string;
  otherUserId: string | null;
  connectionId: string | null;
  tripId: string | null;
  eventId?: string | null;
  threadId: string | null;
  messagingState?: MessagingState;
  activatedAt?: string | null;
  activationCycleStart?: string | null;
  activationCycleEnd?: string | null;
  hasAcceptedInteraction?: boolean;
  isRelationshipPending?: boolean;
  serviceInquiryId?: string | null;
  serviceInquiryRequesterId?: string | null;
  serviceInquiryRecipientId?: string | null;
  serviceInquiryFollowupUsed?: boolean;
  groupId?: string | null;
  groupChatMode?: GroupChatMode | null;
  canPostToGroupThread?: boolean;
  isGroupHost?: boolean;
  eventAccessType?: EventAccessType | null;
  eventChatMode?: EventChatMode | null;
  canPostToEventThread?: boolean;
  isEventHost?: boolean;
};

type ActiveGroupThreadRecord = GroupRecord & {
  isHost: boolean;
};

type EventSidebarSettingsDraft = {
  hasCapacity: boolean;
  capacity: string;
  showGuestList: boolean;
  guestsCanInvite: boolean;
};

type ContactSidebarData = {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  city: string;
  country: string;
  roles: string[];
  danceStyles: string[];
  interests: string[];
  availability: string[];
  languages: string[];
  referencesTotal: number;
  referencesPositive: number;
  referencesByContext: Record<ReferenceContextTag, number>;
  tripsJoinedAccepted: number;
  hostingAccepted: number;
  connectionsCount: number;
  canHost: boolean;
  hostingStatus: string;
  maxGuests: number | null;
  hostingLastMinuteOk: boolean;
  hostingPreferredGuestGender: HostingPreferredGuestGender;
  hostingKidFriendly: boolean;
  hostingPetFriendly: boolean;
  hostingSmokingAllowed: boolean;
  hostingSleepingArrangement: HostingSleepingArrangement;
  hostingGuestShare: string | null;
  hostingTransitAccess: string | null;
  verified: boolean;
  verifiedLabel: string | null;
  mediaItems: ProfileMediaItem[];
};

type ReferencePromptItem = {
  id: string;
  peerUserId: string;
  contextTag: ReferenceContextTag;
  sourceTable: string;
  sourceId: string;
  dueAt: string;
  expiresAt: string;
};

type SubmittedReferenceState = {
  contextTags: Set<ReferenceContextTag>;
  latestSubmittedAt: string | null;
};

type ThreadContextRow = {
  id?: string;
  thread_id?: string;
  source_table?: string;
  source_id?: string;
  context_tag?: string;
  status_tag?: string;
  title?: string | null;
  city?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  requester_id?: string | null;
  recipient_id?: string | null;
  metadata?: unknown;
  updated_at?: string | null;
  created_at?: string | null;
};

type ThreadContextItem = {
  id: string;
  threadId: string;
  sourceTable: string;
  sourceId: string;
  contextTag: ThreadContextTag;
  statusTag: ThreadStatusTag;
  title: string | null;
  city: string | null;
  startDate: string | null;
  endDate: string | null;
  requesterId: string | null;
  recipientId: string | null;
  metadata: Record<string, unknown>;
  updatedAt: string;
  createdAt: string;
};

type ServiceInquiryOwnFlowState = "pending" | "followup_available" | "followup_pending";

type ThreadPrefsPatch = {
  archived_at?: string | null;
  muted_until?: string | null;
  pinned_at?: string | null;
  last_read_at?: string | null;
};

type ThreadParticipantDbRow = {
  thread_id?: string;
  user_id?: string;
  last_read_at?: string | null;
  archived_at?: string | null;
  muted_until?: string | null;
  pinned_at?: string | null;
  messaging_state?: string | null;
  activated_at?: string | null;
  activation_cycle_start?: string | null;
  activation_cycle_end?: string | null;
};

type MessagingSummary = {
  plan: "free" | "premium";
  activeCount: number;
  activeLimit: number;
  monthlyUsed: number;
  monthlyLimit: number;
  pendingCount: number;
  cycleStart: string | null;
  cycleEnd: string | null;
};

type ThreadQuotaSummary = {
  eventCreated: number;
  eventLimit: number | null;
  groupCreated: number;
  groupLimit: number | null;
  eventJoined: number;
  groupJoined: number;
};

type InteractionStatus = "none" | "pending" | "accepted";

type RequestQuotaSummary = {
  used: number;
  limit: number | null;
  remaining: number | null;
};

type ChatFooterCtaState = "request_connect" | "pending" | "start_conversation" | "first_message_request" | "unavailable";

type ConnectRequestModalState = {
  open: boolean;
  targetUserId: string | null;
  targetName: string;
  targetPhotoUrl: string | null;
  connectContext: "member" | "traveller";
  tripId: string | null;
};

type VisibleConnectionLite = {
  id: string;
  other_user_id: string;
  trip_id: string | null;
  connect_context: string | null;
};

type ActivityDraft = {
  activityType: ActivityType;
  note: string;
  dateMode: "none" | "set";
  startAt: string;
  endAt: string;
  linkedMemberUserId: string;
};

const ContactSidebarPanel = dynamic(() => import("@/components/messages/ContactSidebarPanel"), {
  ssr: false,
});
const DarkConnectModal = dynamic(() => import("@/components/DarkConnectModal"), { ssr: false });
const ReportDialog = dynamic(() => import("@/components/messages/ReportDialog"), { ssr: false });
const BlockDialog = dynamic(() => import("@/components/messages/BlockDialog"), { ssr: false });
const ComposeDialog = dynamic(() => import("@/components/messages/ComposeDialog"), { ssr: false });

const QUICK_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉"];
const QUICK_STARTERS = ["Hey! 👋", "Are you available this week?", "Sounds good ✅", "Let’s coordinate details."];
const QUICK_REACTIONS = ["👍", "❤️", "😂", "🔥", "👏", "😮", "😢", "🙏"];
const DEFAULT_ACTIVITY_DRAFT: ActivityDraft = {
  activityType: "practice",
  note: "",
  dateMode: "none",
  startAt: "",
  endAt: "",
  linkedMemberUserId: "",
};
const EMPTY_CONNECT_REQUEST_MODAL: ConnectRequestModalState = {
  open: false,
  targetUserId: null,
  targetName: "Member",
  targetPhotoUrl: null,
  connectContext: "member",
  tripId: null,
};
const DAY_MS = 24 * 60 * 60 * 1000;
const LINKABLE_ACTIVITY_TYPES = new Set<ActivityType>(LINKED_MEMBER_ACTIVITY_TYPES);

function formatSidebarEventRange(startsAt: string, endsAt: string | null) {
  const start = new Date(startsAt);
  const end = endsAt ? new Date(endsAt) : null;
  if (Number.isNaN(start.getTime())) return "";
  const fmt = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  });
  if (!end || Number.isNaN(end.getTime())) return fmt.format(start);
  return `${fmt.format(start)} - ${fmt.format(end)}`;
}

function addOneMonthIso(value?: string | null) {
  const base = value ? new Date(value) : new Date();
  if (Number.isNaN(base.getTime())) {
    const fallback = new Date();
    fallback.setMonth(fallback.getMonth() + 1);
    return fallback.toISOString();
  }
  base.setMonth(base.getMonth() + 1);
  return base.toISOString();
}

const LOCAL_REACTIONS_STORAGE_KEY = "cx_messages_reactions_local_v1";
const LOCAL_MANUAL_UNREAD_STORAGE_KEY = "cx_messages_manual_unread_v1";
const LOCAL_THREAD_DRAFTS_STORAGE_KEY = "cx_messages_thread_drafts_v1";
const LOCAL_ARCHIVED_THREADS_STORAGE_KEY = "cx_messages_archived_threads_v1";
const LOCAL_MUTED_THREADS_STORAGE_KEY = "cx_messages_muted_threads_v1";
const LOCAL_PINNED_THREADS_STORAGE_KEY = "cx_messages_pinned_threads_v1";
const LOCAL_PINNED_THREAD_MESSAGES_STORAGE_KEY = "cx_messages_pinned_thread_messages_v1";
const REPORT_REASON_OPTIONS = [
  "Harassment",
  "Suicide or self-injury",
  "Pretending to be someone else",
  "Violence or dangerous organizations",
  "Nudity or sexual activity",
  "Selling or promoting restricted items",
  "Scam or fraud",
  "Hate speech",
  "Other",
];

const REPLY_MARKER_REGEX = /^\[\[reply:([a-zA-Z0-9_-]+)\]\]\n?/;
const POST_TAG_REGEX = /\[\[post_tag:(update|announcement|ticket|reminder)\]\]\n?/;

function buildComposeTargets(
  rows: VisibleConnectionLite[],
  profilesById: Record<string, { displayName: string; avatarUrl: string | null; city: string; country: string }>
) {
  const dedupe = new Map<string, ComposeConnectionTarget>();
  rows.forEach((row) => {
    if (!row.id) return;
    const profile = profilesById[row.other_user_id];
    const cityCountry = [profile?.city ?? "", profile?.country ?? ""].filter(Boolean).join(", ");
    const subtitle = row.trip_id || row.connect_context === "trip" || row.connect_context === "traveller" ? "Trip thread" : cityCountry || "Connection";
    dedupe.set(row.id, {
      connectionId: row.id,
      otherUserId: row.other_user_id,
      displayName: profile?.displayName ?? "Connection",
      subtitle,
      avatarUrl: profile?.avatarUrl ?? null,
    });
  });
  return Array.from(dedupe.values()).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

function buildTripComposeTargets(
  acceptedTripIds: string[],
  tripsById: Record<string, TripRow>,
  updatedAtByTripId: Record<string, string>
) {
  return acceptedTripIds
    .map((tripId) => {
      const trip = tripsById[tripId];
      const destination = [trip?.destination_city ?? "", trip?.destination_country ?? ""].filter(Boolean).join(", ");
      const start = trip?.start_date ? formatDateShort(trip.start_date) : null;
      const subtitle = [destination || "Trip", start].filter(Boolean).join(" • ");
      return {
        tripId,
        displayName: destination ? `Trip to ${destination}` : "Trip thread",
        subtitle: subtitle || "Trip",
        updatedAt: updatedAtByTripId[tripId] || trip?.start_date || new Date().toISOString(),
      } satisfies ComposeTripTarget;
    })
    .sort((a, b) => toTime(b.updatedAt) - toTime(a.updatedAt));
}

function toTime(value: string | null | undefined) {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatRelative(iso?: string) {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const diff = Math.max(0, Date.now() - t);
  const min = Math.floor(diff / 60000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

function formatDateShort(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  // "2027-02-10" parses as UTC midnight; formatting it in local time showed Feb 9 west of UTC.
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(dateOnly ? { timeZone: "UTC" } : {}) }).format(date);
}

function formatActivityDateTime(iso?: string) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function formatActivityWindow(startAt?: string, endAt?: string) {
  const start = formatActivityDateTime(startAt);
  const end = formatActivityDateTime(endAt);
  if (start && end) return `${start} - ${end}`;
  return start || end || "No dates set";
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function activityTypeIcon(value: string) {
  return ACTIVITY_TYPE_ICONS[normalizeActivityType(value)] ?? "bolt";
}

function parseTripLabel(row: TripRow | null | undefined) {
  if (!row?.destination_city || !row.destination_country) return "Trip chat";
  const datePart = row.start_date ? formatDateShort(row.start_date) : "TBD";
  return `${row.destination_city}, ${row.destination_country} • ${datePart}`;
}

function formatStarterDateWindow(startDate?: string | null, endDate?: string | null) {
  const start = startDate ? formatDateShort(startDate) : "";
  const end = endDate ? formatDateShort(endDate) : "";
  if (start && end) return `${start} - ${end}`;
  return start || end || "those dates";
}

function buildAcceptedStarterMessage(context: ThreadContextItem | null) {
  if (!context) return "Hey! Happy to connect here 🙂";

  if (context.contextTag === "trip_join_request") {
    const city = context.city?.trim() || "your city";
    return `Hey! I’m planning to join your trip to ${city}. Would be great to connect and dance together 🙌`;
  }

  if (context.contextTag === "hosting_request") {
    const city = context.city?.trim() || "your city";
    const dateWindow = formatStarterDateWindow(context.startDate, context.endDate);
    return `Hey! I’ll be in ${city} ${dateWindow}. Would love to connect and see if staying together works 🙂`;
  }

  return "Hey! Happy to connect here 🙂";
}

function formatTime(iso?: string) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
}

function supportsSyncedMessageReactions(kind: ThreadKind) {
  return kind === "connection" || kind === "trip";
}

const CONTEXT_LABELS: Record<ThreadContextTag, string> = {
  connection_request: "Connection request",
  hosting_request: "Hosting request",
  trip_join_request: "Join Trip",
  event_chat: "Event chat",
  activity: "Activity",
  service_inquiry: "Teaching services",
  regular_chat: "Chat",
  teacher_booking: "Booking",
};

// Human words for the small timeline chip on request cards (was showing raw keys like REQUEST_CREATED).
const TIMELINE_ACTION_LABELS: Record<string, string> = {
  request_created: "Request sent",
  request_accepted: "Accepted",
  request_declined: "Declined",
  request_cancelled: "Cancelled",
  request_updated: "Updated",
  system_event: "Update",
};

const STATUS_LABELS: Record<ThreadStatusTag, string> = {
  pending: "Pending",
  accepted: "Accepted",
  declined: "Declined",
  cancelled: "Cancelled",
  active: "Active",
  completed: "Completed",
  expired: "Expired",
  info_shared: "Info shared",
  inquiry_followup_pending: "Follow-up pending",
};

function contextStatusLabel(statusTag: ThreadStatusTag, contextTag?: string | null): string {
  if (contextTag === "connection_request" && statusTag === "active") return "Accepted";
  if (contextTag === "connection_request" && statusTag === "declined") return "Rejected";
  return STATUS_LABELS[statusTag];
}

function contextGroupLabel(tag: ThreadContextTag) {
  if (tag === "connection_request") return "Connections";
  if (tag === "trip_join_request") return "Trips";
  if (tag === "hosting_request") return "Request hosting";
  if (tag === "event_chat") return "Events";
  if (tag === "service_inquiry") return "Teaching services";
  if (tag === "teacher_booking") return "Bookings";
  if (tag === "activity") return "Connections";
  return "Connections";
}

function contextSupportsCancel(tag: ThreadContextTag, metadata?: Record<string, unknown>) {
  if (tag === "connection_request") return true;
  if (tag === "trip_join_request") return true;
  if (tag === "hosting_request") return true;
  if (tag === "event_chat") return typeof metadata?.event_id === "string" && metadata.event_id.length > 0;
  if (tag === "activity") return true;
  if (tag === "teacher_booking") return true;
  return false;
}

function normalizeContextTag(value: string | null | undefined, fallback: ThreadContextTag = "regular_chat"): ThreadContextTag {
  if (value === "connection_request") return value;
  if (value === "hosting_request") return value;
  if (value === "trip_join_request") return value;
  if (value === "event_chat") return value;
  if (value === "activity") return value;
  if (value === "service_inquiry") return value;
  if (value === "teacher_booking") return value;
  if (value === "regular_chat") return value;
  return fallback;
}

function normalizeStatusTag(value: string | null | undefined, fallback: ThreadStatusTag = "active"): ThreadStatusTag {
  if (value === "pending") return value;
  if (value === "accepted") return value;
  if (value === "declined") return value;
  if (value === "cancelled") return value;
  if (value === "active") return value;
  if (value === "completed") return value;
  if (value === "expired") return value;
  if (value === "info_shared") return value;
  if (value === "inquiry_followup_pending") return value;
  return fallback;
}

function normalizeMessagingState(value: string | null | undefined, fallback: MessagingState = "inactive"): MessagingState {
  if (value === "inactive") return value;
  if (value === "active") return value;
  if (value === "archived") return value;
  return fallback;
}

function normalizeMessageType(value: string | null | undefined): "text" | "system" | "request" {
  if (value === "request" || value === "system" || value === "text") return value;
  return "text";
}

function isChatUnlockingContext(context: Pick<ThreadContextItem, "contextTag" | "statusTag">) {
  if (context.contextTag === "event_chat") return false; // event attendance never unlocks private chat
  // An inquiry answered with shared info opens the chat for both people (no follow-up limit).
  if (context.contextTag === "service_inquiry") return context.statusTag === "active" || context.statusTag === "info_shared";
  if (context.contextTag === "regular_chat") return context.statusTag === "active";
  if (context.contextTag === "activity") return context.statusTag === "accepted" || context.statusTag === "active" || context.statusTag === "completed";
  return context.statusTag === "accepted" || context.statusTag === "active";
}

function contextToneClasses(tag: ThreadContextTag) {
  if (tag === "connection_request") return "border-cyan-300/35 bg-cyan-300/10 text-cyan-100";
  if (tag === "hosting_request") return "border-fuchsia-300/35 bg-fuchsia-300/10 text-fuchsia-100";
  if (tag === "trip_join_request") return "border-violet-300/35 bg-violet-300/10 text-violet-100";
  if (tag === "event_chat") return "border-sky-300/35 bg-sky-300/10 text-sky-100";
  if (tag === "activity") return "border-cyan-300/35 bg-[linear-gradient(90deg,rgba(0,245,255,0.14),rgba(255,0,255,0.08))] text-cyan-100";
  if (tag === "service_inquiry") return "border-amber-300/35 bg-amber-300/10 text-amber-100";
  if (tag === "teacher_booking") return "border-violet-300/35 bg-violet-300/10 text-violet-100";
  return "border-white/20 bg-white/[0.05] text-slate-200";
}

function statusToneClasses(tag: ThreadStatusTag) {
  if (tag === "pending") return "border-fuchsia-300/35 bg-fuchsia-300/10 text-fuchsia-100";
  if (tag === "accepted" || tag === "active") return "border-emerald-300/35 bg-emerald-300/10 text-emerald-100";
  if (tag === "completed") return "border-cyan-300/35 bg-cyan-300/10 text-cyan-100";
  if (tag === "info_shared") return "border-cyan-300/35 bg-cyan-300/10 text-cyan-100";
  if (tag === "inquiry_followup_pending") return "border-amber-300/35 bg-amber-300/10 text-amber-100";
  if (tag === "declined") return "border-rose-300/35 bg-rose-300/10 text-rose-100";
  if (tag === "expired") return "border-amber-300/35 bg-amber-300/10 text-amber-100";
  if (tag === "cancelled") return "border-white/20 bg-white/[0.05] text-slate-300";
  return "border-white/20 bg-white/[0.05] text-slate-300";
}

function isPendingLikeStatus(status: ThreadStatusTag) {
  return status === "pending" || status === "inquiry_followup_pending";
}

function parseContextMetadata(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore invalid JSON payloads.
    }
  }
  return {};
}

function parseTeacherInquiryShareSnapshot(metadata: Record<string, unknown>): TeacherInquiryShareSnapshot | null {
  if (asString(metadata.card_type) !== "teacher_inquiry_share") return null;
  const inquiryId = asString(metadata.service_inquiry_id).trim();
  const inquiryKind = asString(metadata.inquiry_kind).trim();
  if (!inquiryId || !inquiryKind || !SERVICE_INQUIRY_KIND_LABELS[inquiryKind as ServiceInquiryKind]) return null;

  const teacherSummaryRaw = asRecord(metadata.teacher_summary);
  const selectedBlocksRaw = Array.isArray(metadata.selected_blocks) ? metadata.selected_blocks : [];
  const selectedBlocks = selectedBlocksRaw
    .map((row) => ({
      id: asString(asRecord(row).id),
      userId: asString(asRecord(row).userId || asRecord(row).user_id),
      kind: asString(asRecord(row).kind) as TeacherInfoBlock["kind"],
      title: asString(asRecord(row).title),
      shortSummary: asString(asRecord(row).shortSummary ?? asRecord(row).short_summary) || null,
      contentJson: parseContextMetadata(asRecord(row).contentJson ?? asRecord(row).content_json) as TeacherInfoBlock["contentJson"],
      isActive: Boolean(asRecord(row).isActive ?? asRecord(row).is_active ?? true),
      position: Number(asRecord(row).position ?? 0) || 0,
      createdAt: asString(asRecord(row).createdAt ?? asRecord(row).created_at) || new Date(0).toISOString(),
      updatedAt: asString(asRecord(row).updatedAt ?? asRecord(row).updated_at) || new Date(0).toISOString(),
    }))
    .filter((block) => block.id && block.userId && block.title);

  return {
    inquiryId,
    inquiryKind: inquiryKind as ServiceInquiryKind,
    headline: asString(metadata.headline).trim() || null,
    introText: asString(metadata.intro_text).trim() || null,
    teacherIntroNote: asString(metadata.teacher_intro_note).trim() || null,
    teacherSummary: {
      userId: asString(teacherSummaryRaw.userId ?? teacherSummaryRaw.user_id),
      displayName: asString(teacherSummaryRaw.displayName ?? teacherSummaryRaw.display_name) || "Teacher",
      avatarUrl: asString(teacherSummaryRaw.avatarUrl ?? teacherSummaryRaw.avatar_url) || null,
      city: asString(teacherSummaryRaw.city) || null,
      country: asString(teacherSummaryRaw.country) || null,
    },
    selectedBlocks,
    profileConfig: null,
    sharedAt: asString(metadata.shared_at) || new Date().toISOString(),
  };
}

function isSchemaMissingMessage(message: string) {
  const text = message.toLowerCase();
  return (
    text.includes("schema cache") ||
    text.includes("does not exist") ||
    text.includes("could not find the table") ||
    text.includes("column") ||
    text.includes("relation") ||
    text.includes("record \"r\" has no field")
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asStringArrayLoose(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
      } catch {
        return [];
      }
    }
    return trimmed
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
  }
  return [];
}

function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function normalizeReferenceContext(value: string): ReferenceContextTag {
  return normalizeReferenceContextTag(value);
}

function emptyReferenceContextCounts(): Record<ReferenceContextTag, number> {
  return REFERENCE_CONTEXT_TAGS.reduce(
    (acc, tag) => {
      acc[tag] = 0;
      return acc;
    },
    {} as Record<ReferenceContextTag, number>
  );
}

function parseDanceStyleKeys(rawDanceSkills: unknown, rawDanceStyles: unknown) {
  const fromSkills =
    rawDanceSkills && typeof rawDanceSkills === "object" && !Array.isArray(rawDanceSkills)
      ? Object.keys(rawDanceSkills as Record<string, unknown>)
      : [];
  const fromStyles = asStringArrayLoose(rawDanceStyles);
  return Array.from(
    new Set(
      [...fromSkills, ...fromStyles]
        .map((style) => style.trim())
        .filter(Boolean)
        .map((style) => style.toLowerCase())
    )
  );
}

function describeContextMeta(context: ThreadContextItem) {
  const parts: string[] = [];
  const activityType = typeof context.metadata.activity_type === "string" ? context.metadata.activity_type : "";
  const inquiryKind = asString(context.metadata.inquiry_kind);
  if (context.contextTag === "activity" && activityType) {
    const activityLabel = activityTypeLabel(activityType);
    if (!context.title || context.title.trim().toLowerCase() !== activityLabel.trim().toLowerCase()) {
      parts.push(activityLabel);
    }
  }
  if (context.contextTag === "service_inquiry" && inquiryKind && SERVICE_INQUIRY_KIND_LABELS[inquiryKind as ServiceInquiryKind]) {
    parts.push(SERVICE_INQUIRY_KIND_LABELS[inquiryKind as ServiceInquiryKind]);
  }
  if (context.city) parts.push(context.city);
  const dateParts = [context.startDate ? formatDateShort(context.startDate) : "", context.endDate ? formatDateShort(context.endDate) : ""].filter(Boolean);
  if (dateParts.length === 2) {
    parts.push(`${dateParts[0]} - ${dateParts[1]}`);
  } else if (dateParts.length === 1) {
    parts.push(dateParts[0]);
  }
  return parts.join(" • ");
}

function describeServiceInquiryRequest(context: ThreadContextItem) {
  if (context.contextTag !== "service_inquiry") return [];
  const parts: Array<{ label: string; value: string }> = [];
  const inquiryKind = asString(context.metadata.inquiry_kind);
  const inquiryLabel =
    inquiryKind && SERVICE_INQUIRY_KIND_LABELS[inquiryKind as ServiceInquiryKind]
      ? SERVICE_INQUIRY_KIND_LABELS[inquiryKind as ServiceInquiryKind]
      : "";
  const requestedDates = asString(context.metadata.requested_dates_text).trim();
  const requesterMessage = asString(context.metadata.requester_message).trim();

  if (inquiryLabel) {
    parts.push({ label: "Request type", value: inquiryLabel });
  }
  if (requestedDates) {
    parts.push({ label: "Requested dates", value: requestedDates });
  }
  if (requesterMessage) {
    parts.push({ label: "Note", value: requesterMessage });
  }
  return parts;
}

function isTripJoinLikeContext(context: ThreadContextItem) {
  if (context.contextTag === "trip_join_request") return true;
  if (context.contextTag !== "activity") return false;
  return normalizeActivityType(asString(context.metadata.activity_type)) === "travelling";
}

function describeTripJoinRequest(context: ThreadContextItem) {
  if (!isTripJoinLikeContext(context)) return [];
  const parts: Array<{ label: string; value: string }> = [];
  const destination = context.city?.trim() ?? "";
  const dates = formatStarterDateWindow(context.startDate, context.endDate);
  const reasonRaw =
    asString(context.metadata.trip_join_reason).trim() ||
    asString(context.metadata.reason).trim();
  const note = asString(context.metadata.note).trim();
  const noteIsDuplicateReason = Boolean(
    reasonRaw &&
      note &&
      note.localeCompare(reasonRaw, undefined, { sensitivity: "accent" }) === 0
  );

  if (destination) {
    parts.push({ label: "Destination", value: destination });
  }
  if (dates && dates !== "those dates") {
    parts.push({ label: "Dates", value: dates });
  }
  if (reasonRaw) {
    parts.push({ label: "Reason", value: tripJoinReasonLabel(reasonRaw) });
  }
  if (note && !noteIsDuplicateReason) {
    parts.push({ label: "Note", value: note });
  }
  return parts;
}

function formatTripJoinBannerMeta(details: Array<{ label: string; value: string }>) {
  const destination = details.find((detail) => detail.label === "Destination")?.value ?? "";
  const dates = details.find((detail) => detail.label === "Dates")?.value ?? "";
  return [destination, dates].filter(Boolean).join(" · ");
}

function describeHostingRequest(context: ThreadContextItem) {
  if (context.contextTag !== "hosting_request") return [];
  const parts: Array<{ label: string; value: string }> = [];
  const requestType = asString(context.metadata.request_type).trim();
  const reasonRaw = asString(context.metadata.reason).trim();
  const normalizedHostingSpaceType = parseHostingSleepingArrangement(reasonRaw);
  const note = asString(context.metadata.message).trim() || asString(context.metadata.note).trim();
  const noteIsDuplicateReason = Boolean(
    reasonRaw &&
      note &&
      note.localeCompare(reasonRaw, undefined, { sensitivity: "accent" }) === 0
  );

  if (reasonRaw) {
    parts.push({
      label: requestType === "offer_to_host" ? "Space type" : "Reason",
      value:
        requestType === "request_hosting"
          ? travelIntentReasonLabel(reasonRaw)
          : normalizedHostingSpaceType
            ? formatSleepingArrangement(normalizedHostingSpaceType)
            : reasonRaw,
    });
  }
  if (note && !noteIsDuplicateReason) {
    parts.push({ label: requestType === "offer_to_host" ? "Invite note" : "Note", value: note });
  }
  return parts;
}

function describeActivityRequest(context: ThreadContextItem) {
  if (context.contextTag !== "activity") return [];
  const parts: Array<{ label: string; value: string }> = [];

  const city = context.city?.trim() ?? "";
  const startDate = context.startDate?.trim() ?? "";
  const endDate = context.endDate?.trim() ?? "";
  const note = asString(context.metadata.note).trim();
  const linkedName = asString(context.metadata.linked_member_display_name).trim();

  if (city) parts.push({ label: "Location", value: city });

  if (startDate && endDate && startDate !== endDate) {
    parts.push({ label: "Dates", value: `${formatDateShort(startDate)} – ${formatDateShort(endDate)}` });
  } else if (startDate) {
    parts.push({ label: "Date", value: formatDateShort(startDate) });
  }

  if (linkedName) parts.push({ label: "With", value: linkedName });
  if (note) parts.push({ label: "Note", value: note });

  return parts;
}

function contextHistoryTitle(context: ThreadContextItem) {
  const activityType = typeof context.metadata.activity_type === "string" ? context.metadata.activity_type : "";
  if (context.contextTag === "activity" && activityType) {
    return activityTypeLabel(activityType);
  }
  return CONTEXT_LABELS[context.contextTag];
}

function contextHistorySummary(context: ThreadContextItem) {
  const activityType = typeof context.metadata.activity_type === "string" ? context.metadata.activity_type : "";
  const contextLabel =
    context.contextTag === "activity" && activityType
      ? activityTypeLabel(activityType)
      : CONTEXT_LABELS[context.contextTag];

  if (context.statusTag === "accepted" || context.statusTag === "active") {
    if (context.contextTag === "connection_request") return "Connection accepted. Chat unlocked.";
    if (context.contextTag === "activity") return `${contextLabel} accepted.`;
    if (context.contextTag === "service_inquiry") return "Teaching services — chat unlocked.";
    return `${contextLabel} accepted.`;
  }
  if (context.statusTag === "info_shared") {
    return "Details shared. The requester can send one follow-up message.";
  }
  if (context.statusTag === "inquiry_followup_pending") {
    return "Follow-up received. Accept the conversation to open normal chat.";
  }
  if (context.statusTag === "completed") {
    return `${contextLabel} completed. Reference prompt becomes available from this interaction.`;
  }
  if (context.statusTag === "declined") {
    return `${contextLabel} declined.`;
  }
  if (context.statusTag === "cancelled") {
    return `${contextLabel} cancelled.`;
  }
  return `${contextLabel} logged in this thread.`;
}

function threadPreviewFromContext(context: ThreadContextItem) {
  const activityType = typeof context.metadata.activity_type === "string" ? context.metadata.activity_type : "";
  const contextLabel =
    isTripJoinLikeContext(context)
      ? "Join Trip"
      : context.contextTag === "activity" && activityType
      ? activityTypeLabel(activityType)
      : CONTEXT_LABELS[context.contextTag];
  const metaDesc = describeContextMeta(context);

  if (context.statusTag === "pending") {
    if (isTripJoinLikeContext(context)) {
      return metaDesc ? `${contextLabel} requested · ${metaDesc}` : `${contextLabel} requested.`;
    }
    if (context.contextTag === "activity") return `${contextLabel} requested.`;
    if (context.contextTag === "service_inquiry") return `${contextLabel} pending.`;
    if (context.contextTag === "teacher_booking") {
      const sessionDate = typeof context.metadata.session_date === "string" ? context.metadata.session_date : "";
      const sessionTime = typeof context.metadata.session_time === "string" ? context.metadata.session_time : "";
      const dateLabel = sessionDate ? formatBookingShortDate(sessionDate) : "";
      const timeLabel = sessionTime ? formatBookingShortTime(sessionTime) : "";
      const meta = [dateLabel, timeLabel].filter(Boolean).join(" · ");
      return meta ? `Private class · ${meta}` : `${contextLabel} pending.`;
    }
    return `${contextLabel} pending.`;
  }
  if (context.statusTag === "info_shared") return "Info shared. You can chat freely.";
  if (context.statusTag === "inquiry_followup_pending") return "Follow-up waiting for teacher approval.";

  return contextHistorySummary(context);
}

function defaultThreadPreview(kind: ThreadKind) {
  if (kind === "trip") return "Trip thread";
  if (kind === "event") return "No messages yet.";
  if (kind === "group") return "No messages yet.";
  if (kind === "connection") return "No messages yet.";
  return "";
}

function latestTextPreview(messages: MessageItem[], fallback: string) {
  const lastText = [...messages]
    .filter((message) => (message.messageType ?? "text") === "text")
    .sort((a, b) => toTime(a.createdAt) - toTime(b.createdAt))
    .at(-1);
  if (!lastText) return fallback;
  const parsed = parseReplyPayload(lastText.body);
  const text = parsed.text.trim();
  return text || fallback;
}

function threadContextResolutionWeight(context: ThreadContextItem) {
  if (context.statusTag === "completed") return 60;
  if (context.statusTag === "accepted") return 50;
  if (context.statusTag === "active") return 45;
  if (context.statusTag === "info_shared") return 44;
  if (context.statusTag === "inquiry_followup_pending") return 43;
  if (context.statusTag === "pending") return 40;
  if (context.statusTag === "declined") return 30;
  if (context.statusTag === "cancelled") return 20;
  return 0;
}

function formatChatDayLabel(iso?: string) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  if (sameDay(date, today)) return "Today";
  if (sameDay(date, yesterday)) return "Yesterday";

  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" }).format(date);
}

const RAW_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseThreadToken(rawToken: string): ParsedThread | null {
  if (!rawToken) return null;
  if (rawToken.startsWith("conn:")) return { kind: "connection", id: rawToken.slice(5) };
  if (rawToken.startsWith("trip:")) return { kind: "trip", id: rawToken.slice(5) };
  if (rawToken.startsWith("direct:")) return { kind: "direct", id: rawToken.slice(7) };
  if (rawToken.startsWith("event:")) return { kind: "event", id: rawToken.slice(6) };
  if (rawToken.startsWith("group:")) return { kind: "group", id: rawToken.slice(6) };
  // Raw UUID with no prefix — treat as a direct thread ID (e.g. links from activity page)
  if (RAW_UUID_RE.test(rawToken)) return { kind: "direct", id: rawToken };
  return { kind: "connection", id: rawToken };
}

function parseFilterTab(rawTab: string | null): FilterTab | null {
  if (!rawTab) return null;
  if (rawTab === "all") return "all";
  if (rawTab === "active") return "active";
  if (rawTab === "pending") return "pending";
  if (rawTab === "archived") return "archived";
  if (rawTab === "created") return "created";
  if (rawTab === "past") return "past";
  return null;
}

function defaultInboxTabForKind(kind: InboxKindFilter): FilterTab {
  // Groups open on "All": "Member" was the default and hid the groups you run ("No threads found for this filter").
  if (kind === "group") return "all";
  return "active";
}

function normalizeThreadKindFilter(kind: ThreadKind): Exclude<InboxKindFilter, "all"> {
  if (kind === "event") return "event";
  if (kind === "group") return "group";
  return "connection";
}

function parseInboxKindFilter(rawKind: string | null): InboxKindFilter | null {
  if (!rawKind) return null;
  if (rawKind === "all") return "all";
  if (rawKind === "connection") return "connection";
  if (rawKind === "event") return "event";
  if (rawKind === "group") return "group";
  if (rawKind === "booking") return "booking";
  if (rawKind === "service") return "service";
  return null;
}

function daysUntilPendingExpiry(context: ThreadContextItem) {
  const base = toTime(context.createdAt || context.updatedAt);
  if (!base) return null;
  const expiry = base + 14 * 24 * 60 * 60 * 1000;
  const diff = expiry - Date.now();
  return Math.max(0, Math.ceil(diff / (24 * 60 * 60 * 1000)));
}

function isLivePendingContext(context: ThreadContextItem) {
  if (!isPendingLikeStatus(context.statusTag)) return false;
  // A private class request for a date that has passed can't be answered any more.
  if (context.contextTag === "teacher_booking") {
    const sessionDate = typeof context.metadata.session_date === "string" ? context.metadata.session_date.slice(0, 10) : "";
    if (sessionDate && sessionDate < new Date().toLocaleDateString("en-CA")) return false;
    // A class request stays open until its date (a booking 2 months ahead used to vanish after 14 days).
    if (sessionDate) return true;
  }
  const days = daysUntilPendingExpiry(context);
  return days === null || days > 0;
}

function formatRemaining(ms: number) {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

function isPermanentMute(until: string | null | undefined) {
  const value = toTime(until);
  if (!value) return false;
  return value - Date.now() > 10 * 365 * 24 * 60 * 60 * 1000;
}

function formatDaysLeft(days: number) {
  if (days <= 0) return "Expires today.";
  if (days === 1) return "1 day left.";
  return `${days} days left.`;
}

function parseReplyPayload(body: string) {
  const raw = body ?? "";
  const replyMatch = raw.match(REPLY_MARKER_REGEX);
  const replyToId = replyMatch ? (replyMatch[1] ?? null) : null;
  const withoutReply = replyToId ? raw.replace(REPLY_MARKER_REGEX, "") : raw;
  const tagMatch = withoutReply.match(POST_TAG_REGEX);
  const postTag = tagMatch ? (tagMatch[1] ?? null) : null;
  const text = postTag ? withoutReply.replace(POST_TAG_REGEX, "") : withoutReply;
  return { replyToId, postTag, text };
}

function toSingleLineText(value: string, max = 140) {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max).trimEnd()}...`;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderHighlightedMessageText(text: string, query: string, isCurrentMatch = false): ReactNode {
  const needle = query.trim();
  if (!needle) return text;
  const regex = new RegExp(`(${escapeRegExp(needle)})`, "gi");
  const parts = text.split(regex);
  if (parts.length <= 1) return text;
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <span
        key={`${part}-${index}`}
        className={
          isCurrentMatch
            ? "rounded bg-[#0b1015]/25 px-0.5 text-inherit shadow-[0_0_0_1px_rgba(13,242,242,0.28)]"
            : "rounded bg-[#0b1015]/18 px-0.5 text-inherit"
        }
      >
        {part}
      </span>
    ) : (
      <span key={`${part}-${index}`}>{part}</span>
    )
  );
}

function buildReactionAggregateMap(rows: MessageReactionDbRow[], viewerId: string | null) {
  const byMessage: Record<string, Record<string, MessageReactionAggregate>> = {};

  rows.forEach((row) => {
    const messageId = row.message_id ?? "";
    const emoji = row.emoji ?? "";
    const reactorId = row.reactor_id ?? "";
    if (!messageId || !emoji) return;

    if (!byMessage[messageId]) byMessage[messageId] = {};
    if (!byMessage[messageId][emoji]) {
      byMessage[messageId][emoji] = { emoji, count: 0, mine: false };
    }
    byMessage[messageId][emoji].count += 1;
    if (viewerId && reactorId === viewerId) {
      byMessage[messageId][emoji].mine = true;
    }
  });

  const result: Record<string, MessageReactionAggregate[]> = {};
  Object.entries(byMessage).forEach(([messageId, emojiMap]) => {
    result[messageId] = Object.values(emojiMap).sort((a, b) => b.count - a.count || a.emoji.localeCompare(b.emoji));
  });
  return result;
}

function shouldFallbackPrefs(message: string) {
  const lower = message.toLowerCase();
  return (
    lower.includes("archived_at") ||
      lower.includes("muted_until") ||
      lower.includes("pinned_at") ||
      lower.includes("last_read_at") ||
      lower.includes("schema cache") ||
    lower.includes("column") ||
    lower.includes("could not find the table") ||
    lower.includes("relation") ||
    lower.includes("permission") ||
    lower.includes("row-level security") ||
    lower.includes("rls") ||
    lower.includes("policy") ||
    lower.includes("forbidden")
  );
}

function normalizeThreadContextRow(row: ThreadContextRow): ThreadContextItem | null {
  const id = row.id ?? "";
  const threadId = row.thread_id ?? "";
  const sourceTable = row.source_table ?? "";
  const sourceId = row.source_id ?? "";
  if (!id || !threadId || !sourceTable || !sourceId) return null;

  return {
    id,
    threadId,
    sourceTable,
    sourceId,
    contextTag: normalizeContextTag(row.context_tag),
    statusTag: normalizeStatusTag(row.status_tag),
    title: row.title ?? null,
    city: row.city ?? null,
    startDate: row.start_date ?? null,
    endDate: row.end_date ?? null,
    requesterId: row.requester_id ?? null,
    recipientId: row.recipient_id ?? null,
    metadata: parseContextMetadata(row.metadata),
    updatedAt: row.updated_at ?? row.created_at ?? new Date().toISOString(),
    createdAt: row.created_at ?? row.updated_at ?? new Date().toISOString(),
  };
}

function enrichThreadWithContext(thread: ThreadRow, contexts: ThreadContextItem[]): ThreadRow {
  const sorted = collapseDuplicateThreadContexts(contexts);
  const pending = sorted.find((context) => isLivePendingContext(context)) ?? null;
  const primary = pending ?? sorted[0] ?? null;
  const hasAcceptedInteraction = sorted.some(isChatUnlockingContext);
  const isRelationshipPending = Boolean(pending) && !hasAcceptedInteraction;

  const fallbackContext: ThreadContextTag = thread.kind === "event" ? "event_chat" : "regular_chat";
  const contextTag = primary?.contextTag ?? thread.contextTag ?? fallbackContext;
  const statusTag = primary?.statusTag ?? thread.statusTag ?? "active";
  const metaLabel = primary ? describeContextMeta(primary) : thread.metaLabel ?? "";

  // Prefer the teacher_booking context's requester/recipient when present so
  // the inbox Sent/Received badge reflects the booking, not an older connection.
  const bookingContext = sorted.find((context) => context.contextTag === "teacher_booking") ?? null;
  const serviceContext = sorted.find((context) => context.contextTag === "service_inquiry") ?? null;
  const partyContext = bookingContext ?? serviceContext ?? primary;

  return {
    ...thread,
    contextTag,
    statusTag,
    hasPendingRequest: sorted.some((context) => isLivePendingContext(context)) || Boolean(thread.hasPendingRequest),
    hasAcceptedInteraction,
    isRelationshipPending,
    metaLabel,
    preview: primary && isLivePendingContext(primary) ? threadPreviewFromContext(primary) : thread.preview,
    // The time next to the preview should be the newer of the last message and the request shown
    // (a request sent just now showed "1h", the age of the last message).
    updatedAt:
      primary && isLivePendingContext(primary) && toTime(primary.updatedAt || primary.createdAt) > toTime(thread.updatedAt)
        ? primary.updatedAt || primary.createdAt || thread.updatedAt
        : thread.updatedAt,
    requesterId: partyContext?.requesterId ?? thread.requesterId ?? null,
    recipientId: partyContext?.recipientId ?? thread.recipientId ?? null,
    hasBookingContext: Boolean(bookingContext),
    hasServiceContext: Boolean(serviceContext),
  };
}

function shouldIncludeInboxThread(thread: ThreadRow) {
  // Exclude bare direct threads with no identifiable peer — unresolvable orphans
  if (thread.kind === "direct" && !thread.otherUserId) return false;
  return true;
}

function collapseDuplicateDirectConnectionThreads(rows: ThreadRow[]): ThreadRow[] {
  // If both a connection thread and a direct thread exist for the same user pair,
  // keep only the connection thread.
  const connectionUserIds = new Set(
    rows.filter((r) => r.kind === "connection" && r.otherUserId).map((r) => r.otherUserId as string)
  );
  // If multiple direct threads exist for the same user pair, keep the one with content.
  const directByUser = new Map<string, ThreadRow>();
  for (const r of rows) {
    if (r.kind !== "direct" || !r.otherUserId) continue;
    const existing = directByUser.get(r.otherUserId);
    if (!existing) { directByUser.set(r.otherUserId, r); continue; }
    const rHasContent = Boolean(r.preview?.trim()) || r.messagingState === "active";
    const existingHasContent = Boolean(existing.preview?.trim()) || existing.messagingState === "active";
    if (rHasContent && !existingHasContent) directByUser.set(r.otherUserId, r);
  }
  const keepDirectIds = new Set(Array.from(directByUser.values()).map((r) => r.dbThreadId ?? r.threadId));
  return rows.filter((r) => {
    if (r.kind === "direct" && r.otherUserId && connectionUserIds.has(r.otherUserId)) return false;
    if (r.kind === "direct" && r.otherUserId && !keepDirectIds.has(r.dbThreadId ?? r.threadId)) return false;
    return true;
  });
}

function inboxKindLabel(kind: InboxKindFilter) {
  // "Chats": this list also holds chats with people you aren't connected with (a student's teacher).
  if (kind === "connection") return "Chats";
  if (kind === "event") return "Events";
  if (kind === "group") return "Groups";
  if (kind === "booking") return "Bookings";
  if (kind === "service") return "Service Inquiries";
  return "All types";
}

function normalizeInboxTabForKind(kind: InboxKindFilter, tab: FilterTab): FilterTab {
  if (tab === "archived") return "archived";
  return tab;
}

function eventTypeBadgeClass(eventType: string) {
  const key = eventType.trim().toLowerCase();
  if (key.includes("festival") || key.includes("congress")) return "border-fuchsia-300/40 bg-fuchsia-500/15 text-fuchsia-100";
  if (key.includes("workshop") || key.includes("class")) return "border-cyan-300/40 bg-cyan-500/15 text-cyan-100";
  if (key.includes("social")) return "border-emerald-300/40 bg-emerald-500/15 text-emerald-100";
  return "border-white/15 bg-white/[0.06] text-white/75";
}

function threadContextPriority(context: ThreadContextItem) {
  const pendingBoost = isPendingLikeStatus(context.statusTag) ? 100 : 0;
  const statusWeight =
    context.statusTag === "accepted" ? 50 :
    context.statusTag === "completed" ? 40 :
    context.statusTag === "active" ? 30 :
    context.statusTag === "info_shared" ? 28 :
    context.statusTag === "inquiry_followup_pending" ? 26 :
    context.statusTag === "declined" ? 20 :
    context.statusTag === "cancelled" ? 10 :
    0;
  const tagWeight =
    context.contextTag === "teacher_booking" ? 60 :
    context.contextTag === "connection_request" ? 50 :
    context.contextTag === "trip_join_request" ? 40 :
    context.contextTag === "hosting_request" ? 30 :
    context.contextTag === "event_chat" ? 20 :
    context.contextTag === "service_inquiry" ? 15 :
    context.contextTag === "activity" ? 10 :
    0;
  return pendingBoost + statusWeight + tagWeight;
}

function collapseDuplicateThreadContexts(contexts: ThreadContextItem[]): ThreadContextItem[] {
  const bySource = new Map<string, ThreadContextItem>();

  contexts.forEach((context) => {
    const key = `${context.sourceTable}:${context.sourceId}`;
    const existing = bySource.get(key);
    if (!existing) {
      bySource.set(key, context);
      return;
    }

    const contextTime = toTime(context.updatedAt);
    const existingTime = toTime(existing.updatedAt);
    const contextResolution = threadContextResolutionWeight(context);
    const existingResolution = threadContextResolutionWeight(existing);
    const contextPriority = threadContextPriority(context);
    const existingPriority = threadContextPriority(existing);

    if (
      contextResolution > existingResolution ||
      (contextResolution === existingResolution &&
        (contextTime > existingTime ||
          (contextTime === existingTime && contextPriority > existingPriority)))
    ) {
      bySource.set(key, context);
    }
  });

  const collapsed = Array.from(bySource.values());
  const canonicalConnection = [...collapsed]
    .filter((context) => context.contextTag === "connection_request")
    .sort((a, b) => {
      const resolutionDelta = threadContextResolutionWeight(b) - threadContextResolutionWeight(a);
      if (resolutionDelta !== 0) return resolutionDelta;
      const timeDelta = toTime(b.updatedAt) - toTime(a.updatedAt);
      if (timeDelta !== 0) return timeDelta;
      return threadContextPriority(b) - threadContextPriority(a);
    })[0];

  const filtered = canonicalConnection
    ? collapsed.filter((context) => context.contextTag !== "connection_request" || context.id === canonicalConnection.id)
    : collapsed;

  return filtered.sort((a, b) => {
    const aPriority = threadContextPriority(a);
    const bPriority = threadContextPriority(b);
    if (aPriority !== bPriority) return bPriority - aPriority;
    return toTime(b.updatedAt) - toTime(a.updatedAt);
  });
}

function isStableInboxSubtitle(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.includes("•")) return false;
  if (/^from\b/i.test(trimmed)) return false;
  if (/^trip\b/i.test(trimmed)) return false;
  if (/^event\b/i.test(trimmed)) return false;
  return true;
}

function normalizeInboxThreadSummary(thread: ThreadRow, candidates: ThreadRow[] = [thread]): ThreadRow {
  const hasPending = isPendingLikeStatus(thread.statusTag ?? "active") || Boolean(thread.hasPendingRequest);
  if (thread.kind !== "connection" && thread.kind !== "direct") {
    return hasPending ? thread : { ...thread, metaLabel: "" };
  }

  const preferredSubtitle =
    candidates
      .map((row) => row.subtitle)
      .find((value) => isStableInboxSubtitle(value)) ||
    candidates
      .map((row) => row.metaLabel ?? "")
      .find((value) => isStableInboxSubtitle(value)) ||
    thread.subtitle;

  return {
    ...thread,
    subtitle: hasPending ? thread.subtitle : preferredSubtitle,
    metaLabel: hasPending ? thread.metaLabel : "",
  };
}

function collapseDuplicateInboxThreads(rows: ThreadRow[]): ThreadRow[] {
  const byKey = new Map<string, ThreadRow>();

  rows.forEach((row) => {
    const dedupeKey =
      (row.kind === "connection" || row.kind === "direct") && row.otherUserId
        ? `member:${row.otherUserId}`
        : `thread:${row.threadId}`;
    const existing = byKey.get(dedupeKey);
    if (!existing) {
      byKey.set(dedupeKey, row);
      return;
    }

    const rowTime = toTime(row.updatedAt);
    const existingTime = toTime(existing.updatedAt);

    const rowHasContent = Boolean(row.preview?.trim()) || row.messagingState === "active";
    const existingHasContent = Boolean(existing.preview?.trim()) || existing.messagingState === "active";

    // Prefer connection threads over direct threads (connection threads have full context)
    const rowIsConn = row.kind === "connection";
    const existingIsConn = existing.kind === "connection";

    // Among two connections, prefer the one with more contexts (richer history)
    const rowCtxCount = (row as ThreadRow & { contextCount?: number }).contextCount ?? 0;
    const existingCtxCount = (existing as ThreadRow & { contextCount?: number }).contextCount ?? 0;

    const preferRow =
      (rowIsConn && !existingIsConn) ||
      (rowIsConn && existingIsConn && rowCtxCount > existingCtxCount) ||
      (rowIsConn && existingIsConn && rowCtxCount === existingCtxCount && rowTime > existingTime) ||
      (!rowIsConn && !existingIsConn && rowHasContent && !existingHasContent) ||
      (!rowIsConn && !existingIsConn && rowHasContent === existingHasContent && rowTime > existingTime);

    const winner = preferRow ? row : existing;
    const loser = preferRow ? existing : row;

    const merged = {
      ...winner,
      unreadCount: Math.max(winner.unreadCount, loser.unreadCount),
      hasPendingRequest: Boolean(winner.hasPendingRequest || loser.hasPendingRequest),
    } satisfies ThreadRow;

    byKey.set(dedupeKey, normalizeInboxThreadSummary(merged, [winner, loser]));
  });

  return Array.from(byKey.values())
    .map((row) => normalizeInboxThreadSummary(row))
    .sort((a, b) => toTime(b.updatedAt) - toTime(a.updatedAt));
}

function deriveThreadPreviewFromState(params: {
  thread: ThreadRow;
  contexts: ThreadContextItem[];
  messages: MessageItem[];
}) {
  const collapsed = collapseDuplicateThreadContexts(params.contexts);
  const pending = collapsed.find((context) => isLivePendingContext(context)) ?? null;
  if (pending) return threadPreviewFromContext(pending);
  return latestTextPreview(params.messages, defaultThreadPreview(params.thread.kind));
}

const remoteImageLoader = ({ src }: ImageLoaderProps) => src;

function MessagesPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedThreadToken = searchParams.get("thread")?.trim() || null;
  const requestedToUserId = searchParams.get("to")?.trim() || null;
  const initialKind = parseInboxKindFilter(searchParams.get("kind")) ?? "connection";
  const initialTab = parseFilterTab(searchParams.get("tab")) ?? defaultInboxTabForKind(initialKind);
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [threadsHydrated, setThreadsHydrated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<FilterTab>(initialTab);
  const [kindFilter, setKindFilter] = useState<InboxKindFilter>(initialKind);
  type EventInvitation = {
    id: string;
    event_id: string;
    status: string | null;
    created_at: string;
    event: { title: string; starts_at: string | null; ends_at: string | null; cover_url: string | null; city: string | null; country: string | null };
    inviter: { display_name: string; avatar_url: string | null } | null;
  };
  const [eventInvitations, setEventInvitations] = useState<EventInvitation[]>([]);
  const [invitationBusyId, setInvitationBusyId] = useState<string | null>(null);
  const [inboxFilterMenuOpen, setInboxFilterMenuOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeQuery, setComposeQuery] = useState("");
  const [composeConnectionTargets, setComposeConnectionTargets] = useState<ComposeConnectionTarget[]>([]);
  const [composeTripTargets, setComposeTripTargets] = useState<ComposeTripTarget[]>([]);
  const [threadContextsByDbId, setThreadContextsByDbId] = useState<Record<string, ThreadContextItem[]>>({});
  const [activeFallbackContext, setActiveFallbackContext] = useState<ThreadContextItem | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const { pullY, refreshing: ptrRefreshing } = usePullToRefresh(() => setReloadTick((t) => t + 1));
  // Phones: the page follows the visible area, so with the keyboard open the chat header stays at the top
  // and the message box sits right above the keyboard.
  const pageRootRef = useRef<HTMLDivElement | null>(null);
  usePinToVisualViewport(pageRootRef);
  const [meId, setMeId] = useState<string | null>(null);
  const [viewerBookingEnabled, setViewerBookingEnabled] = useState<boolean | null>(null);
  const [viewerServiceEnabled, setViewerServiceEnabled] = useState<boolean | null>(null);
  // Which inbox filter a thread belongs to. Bookings/Service filters are only shown to teachers,
  // so for everyone else (e.g. a student who booked a class) those chats live under Connections.
  const threadBucket = useCallback(
    (thread: ThreadRow): "connection" | "event" | "group" | "booking" | "service" => {
      if (thread.kind === "event") return "event";
      if (thread.kind === "group") return "group";
      if (thread.contextTag === "teacher_booking") return viewerBookingEnabled === false ? "connection" : "booking";
      if (thread.contextTag === "service_inquiry") return viewerServiceEnabled === false ? "connection" : "service";
      return "connection";
    },
    [viewerBookingEnabled, viewerServiceEnabled]
  );
  const [activeThreadToken, setActiveThreadToken] = useState<string | null>(null);
  const [activeMeta, setActiveMeta] = useState<ActiveThreadMeta | null>(null);
  const [activeThreadEntitlement, setActiveThreadEntitlement] = useState<{ effectiveStatus: string; opensAt: string; expiresAt: string } | null>(null);
  const [contactSidebar, setContactSidebar] = useState<ContactSidebarData | null>(null);
  const [activeReferencePrompt, setActiveReferencePrompt] = useState<ReferencePromptItem | null>(null);
  const [submittedReferenceState, setSubmittedReferenceState] = useState<SubmittedReferenceState>({
    contextTags: new Set<ReferenceContextTag>(),
    latestSubmittedAt: null,
  });
  const [contactSidebarLoading, setContactSidebarLoading] = useState(false);
  const [contactSidebarError, setContactSidebarError] = useState<string | null>(null);
  const [activeMessages, setActiveMessages] = useState<MessageItem[]>([]);
  const activeMessagesRef = useRef<MessageItem[]>([]);
  useEffect(() => {
    activeMessagesRef.current = activeMessages;
  }, [activeMessages]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  // Why a message didn't send, shown under the bubble (the banner at the top is off screen on phones).
  const [failedSendReasons, setFailedSendReasons] = useState<Record<string, string>>({});
  const [messagingSummary, setMessagingSummary] = useState<MessagingSummary | null>(() => {
    try {
      const raw = typeof window !== "undefined" ? localStorage.getItem("cx_messaging_summary") : null;
      return raw ? (JSON.parse(raw) as MessagingSummary) : null;
    } catch { return null; }
  });
  const [bookingUsage, setBookingUsage] = useState<{ used: number; limit: number | null; remaining: number | null } | null>(null);
  const [serviceUsage, setServiceUsage] = useState<{ used: number; limit: number | null; remaining: number | null } | null>(null);
  const [threadQuotaSummary, setThreadQuotaSummary] = useState<ThreadQuotaSummary | null>(null);
  const [requestQuotaSummary, setRequestQuotaSummary] = useState<RequestQuotaSummary | null>(() => {
    try {
      const raw = typeof window !== "undefined" ? localStorage.getItem("cx_request_quota_summary") : null;
      return raw ? (JSON.parse(raw) as RequestQuotaSummary) : null;
    } catch { return null; }
  });
  const [activityComposerOpen, setActivityComposerOpen] = useState(false);
  const [activityDraft, setActivityDraft] = useState<ActivityDraft>(DEFAULT_ACTIVITY_DRAFT);
  const [activityBusy, setActivityBusy] = useState(false);
  const [activityNoteOpen, setActivityNoteOpen] = useState(false);
  const [activityPendingWarning, setActivityPendingWarning] = useState<string | null>(null);
  const [activityPendingThreadToken, setActivityPendingThreadToken] = useState<string | null>(null);
  const [activityComposerError, setActivityComposerError] = useState<string | null>(null);
  const [activityRequestsUsed, setActivityRequestsUsed] = useState<number | null>(null);
  const [activityRequestsLimit, setActivityRequestsLimit] = useState<number | null>(null);
  const [activityLinkedConnectionOptions, setActivityLinkedConnectionOptions] = useState<LinkedMemberOption[]>([]);
  const [activityLinkedPickerOpen, setActivityLinkedPickerOpen] = useState(false);
  const [activityLinkedMemberQuery, setActivityLinkedMemberQuery] = useState("");
  const activityDraftUsesDateRange = useMemo(
    () => activityUsesDateRange(activityDraft.activityType),
    [activityDraft.activityType]
  );
  const activitySupportsLinkedMember = LINKABLE_ACTIVITY_TYPES.has(activityDraft.activityType);
  const pendingActivityUserIds = useMemo(() => {
    const ids = new Set<string>();
    threads.forEach((t) => {
      if ((t.hasPendingRequest || t.statusTag === "pending") && t.otherUserId) {
        ids.add(t.otherUserId);
      }
    });
    return ids;
  }, [threads]);

  const filteredActivityLinkedConnectionOptions = useMemo(() => {
    const query = activityLinkedMemberQuery.trim().toLowerCase();
    const options = activityLinkedConnectionOptions.filter(
      (option) => option.userId !== activeMeta?.otherUserId && !pendingActivityUserIds.has(option.userId)
    );
    if (!query) return options;
    return options.filter((option) => [option.displayName, option.city, option.country].join(" ").toLowerCase().includes(query));
  }, [activeMeta?.otherUserId, activityLinkedConnectionOptions, activityLinkedMemberQuery, pendingActivityUserIds]);
  const [threadDbSupported, setThreadDbSupported] = useState(true);
  const [threadBody, setThreadBody] = useState("");
  const threadBodyRef = useRef("");
  const [threadBodyLen, setThreadBodyLen] = useState(0);
  const counterRef = useRef<HTMLSpanElement | null>(null);
  const postBtnRef = useRef<HTMLButtonElement | null>(null);
  const postBtnEventRef = useRef<HTMLButtonElement | null>(null);
  const syncComposerLen = useCallback((len: number) => {
    if (counterRef.current) counterRef.current.textContent = `${len}/600`;
    if (postBtnRef.current) postBtnRef.current.disabled = len === 0;
    if (postBtnEventRef.current) postBtnEventRef.current.disabled = len === 0;
  }, []);
  const [sending, setSending] = useState(false);
  const [threadInfo, setThreadInfo] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("Scam or fraud");
  const [reportNote, setReportNote] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportFromMessageId, setReportFromMessageId] = useState<string | null>(null);
  const [blockOpen, setBlockOpen] = useState(false);
  const [blockReason, setBlockReason] = useState("Safety concern");
  const [blockNote, setBlockNote] = useState("");
  const [blockBusy, setBlockBusy] = useState(false);
  const [archivedThreads, setArchivedThreads] = useState<Record<string, true>>({});
  const [mutedUntilByThread, setMutedUntilByThread] = useState<Record<string, string>>({});
  const [pinnedThreads, setPinnedThreads] = useState<Record<string, true>>({});
  const [pinnedMessagesByThread, setPinnedMessagesByThread] = useState<Record<string, Array<{ id: string; text: string; senderName: string }>>>({});
  const [threadPrefsInLocalMode, setThreadPrefsInLocalMode] = useState(false);
  const [activeLastReadAt, setActiveLastReadAt] = useState<string | null>(null);
  const [activePeerLastReadAt, setActivePeerLastReadAt] = useState<string | null>(null);
  const [openMessageMenuId, setOpenMessageMenuId] = useState<string | null>(null);
  const [messageMenuAnchor, setMessageMenuAnchor] = useState<{ x: number; y: number; bottom: number } | null>(null);
  const [openThreadRowMenuId, setOpenThreadRowMenuId] = useState<string | null>(null);
  const [archiveToContinueOpen, setArchiveToContinueOpen] = useState(false);
  const [requestActionBusyId, setRequestActionBusyId] = useState<string | null>(null);
  // Booking cards in the thread: one action at a time, and cancelling needs a second tap (a stray tap on a phone cancelled a session).
  const [bookingCardBusyId, setBookingCardBusyId] = useState<string | null>(null);
  const [bookingCancelConfirmId, setBookingCancelConfirmId] = useState<string | null>(null);
  const [groupSettingsBusy, setGroupSettingsBusy] = useState(false);
  const [groupExitModalOpen, setGroupExitModalOpen] = useState(false);
  const [groupExitStep, setGroupExitStep] = useState<"choose" | "transfer" | "delete">("choose");
  const [groupExitMembers, setGroupExitMembers] = useState<SidebarProfilePreview[]>([]);
  const [groupExitMembersLoading, setGroupExitMembersLoading] = useState(false);
  const [groupExitTransferTo, setGroupExitTransferTo] = useState<string | null>(null);
  const [groupExitBusy, setGroupExitBusy] = useState(false);
  const [groupExitError, setGroupExitError] = useState<string | null>(null);
  const [groupExitTarget, setGroupExitTarget] = useState<{ id: string; title: string; isHost: boolean } | null>(null);
  const [groupExitMemberQuery, setGroupExitMemberQuery] = useState("");
  const [eventArchiveModalOpen, setEventArchiveModalOpen] = useState(false);
  const [eventArchiveTarget, setEventArchiveTarget] = useState<{ threadToken: string; dbThreadId: string | null; eventId: string; title: string } | null>(null);
  const [eventArchiveBusy, setEventArchiveBusy] = useState(false);
  const [eventArchiveError, setEventArchiveError] = useState<string | null>(null);
  const [eventSettingsBusy, setEventSettingsBusy] = useState(false);
  const [chatFooterBusy, setChatFooterBusy] = useState<"request" | "activate" | null>(null);
  const [showActivateConfirm, setShowActivateConfirm] = useState(false);
  const [showFirstMessageModal, setShowFirstMessageModal] = useState(false);
  const [firstMessageBody, setFirstMessageBody] = useState("");
  const [pendingAutoActivateToken, setPendingAutoActivateToken] = useState<string | null>(null);
  const [cancelConfirmContext, setCancelConfirmContext] = useState<{ contextId: string; title: string } | null>(null);
  const [messageToDelete, setMessageToDelete] = useState<MessageItem | null>(null);
  const [cancelConfirmNote, setCancelConfirmNote] = useState("");
  const [editActivityContext, setEditActivityContext] = useState<{ contextId: string; sourceId: string; title: string; activityType: string; note: string; dateMode: "set" | "none"; startAt: string; endAt: string } | null>(null);
  const [editActivityBusy, setEditActivityBusy] = useState(false);
  const [connectRequestModal, setConnectRequestModal] = useState<ConnectRequestModalState>(EMPTY_CONNECT_REQUEST_MODAL);
  const [optimisticActivatedByThread, setOptimisticActivatedByThread] = useState<
    Record<string, { activatedAt: string; activationEnd: string }>
  >({});
  const [shareInquiryContext, setShareInquiryContext] = useState<ThreadContextItem | null>(null);
  const [shareInquiryBlocks, setShareInquiryBlocks] = useState<TeacherInfoBlock[]>([]);
  const [shareInquiryBusy, setShareInquiryBusy] = useState(false);
  const [shareInquiryError, setShareInquiryError] = useState<string | null>(null);
  const [chatBookingOpen, setChatBookingOpen] = useState(false);
  const [chatBookingAvailable, setChatBookingAvailable] = useState(false);
  const [conversationSearchQuery, setConversationSearchQuery] = useState("");
  const [conversationSearchIndex, setConversationSearchIndex] = useState(0);

  useEffect(() => {
    if (activityDraft.dateMode === "none" && (activityDraft.startAt || activityDraft.endAt)) {
      setActivityDraft((prev) => ({ ...prev, startAt: "", endAt: "" }));
      return;
    }
    if (!activityDraftUsesDateRange && activityDraft.endAt) {
      setActivityDraft((prev) => ({ ...prev, endAt: "" }));
    }
  }, [activityDraft.dateMode, activityDraft.endAt, activityDraft.startAt, activityDraftUsesDateRange]);
  useEffect(() => {
    if (activitySupportsLinkedMember) return;
    if (!activityDraft.linkedMemberUserId && !activityLinkedPickerOpen && !activityLinkedMemberQuery) return;
    setActivityDraft((prev) => ({ ...prev, linkedMemberUserId: "" }));
    setActivityLinkedPickerOpen(false);
    setActivityLinkedMemberQuery("");
  }, [activityDraft.linkedMemberUserId, activityLinkedMemberQuery, activityLinkedPickerOpen, activitySupportsLinkedMember]);

  useEffect(() => {
    let cancelled = false;

    async function checkPendingPairConflict() {
      if (!activityComposerOpen || !activeMeta?.otherUserId) {
        if (!cancelled) setActivityPendingWarning(null);
        return;
      }

      try {
        const details = await fetchPendingPairConflictDetails(activeMeta.otherUserId);
        if (cancelled) return;
        setActivityPendingWarning(details?.message ?? null);
        setActivityPendingThreadToken(details?.threadToken ?? null);
      } catch {
        if (!cancelled) { setActivityPendingWarning(null); setActivityPendingThreadToken(null); }
      }
    }

    void checkPendingPairConflict();
    return () => {
      cancelled = true;
    };
  }, [activityComposerOpen, activeMeta?.otherUserId]);

  useEffect(() => {
    if (!activityComposerOpen) {
      setActivityComposerError(null);
      return;
    }
    setActivityComposerError(null);
  }, [activityComposerOpen, activeMeta?.otherUserId]);

  useEffect(() => {
    let cancelled = false;

    async function loadLinkedConnections() {
      if (!activityComposerOpen || !meId) {
        if (!cancelled) {
          setActivityLinkedConnectionOptions([]);
          setActivityLinkedPickerOpen(false);
          setActivityLinkedMemberQuery("");
        }
        return;
      }

      try {
        const options = await fetchLinkedConnectionOptions(supabase, meId);
        if (!cancelled) setActivityLinkedConnectionOptions(options);
      } catch {
        if (!cancelled) setActivityLinkedConnectionOptions([]);
      }
    }

    void loadLinkedConnections();
    return () => {
      cancelled = true;
    };
  }, [activityComposerOpen, meId]);
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [manualUnreadByThread, setManualUnreadByThread] = useState<Record<string, true>>({});
  const [threadDrafts, setThreadDrafts] = useState<Record<string, string>>({});
  const [hoveredUnreadThreadId, setHoveredUnreadThreadId] = useState<string | null>(null);
  const [recentlyUpdatedThreadIds, setRecentlyUpdatedThreadIds] = useState<Record<string, true>>({});
  const [messageReactions, setMessageReactions] = useState<Record<string, MessageReactionAggregate[]>>({});
  const [reactionsServerSupported, setReactionsServerSupported] = useState(true);
  const [localReactionsByThread, setLocalReactionsByThread] = useState<
    Record<string, Record<string, MessageReactionAggregate[]>>
  >({});
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const [eventPostTag, setEventPostTag] = useState<"update" | "announcement" | "ticket" | "reminder">("update");
  const [eventPostTagOpen, setEventPostTagOpen] = useState(false);
  const [, setPeerTyping] = useState(false);
  const [meAvatarUrl, setMeAvatarUrl] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [clockMs, setClockMs] = useState(Date.now());
  const [connectionEventsFeed, setConnectionEventsFeed] = useState<
    Array<{
      id: string;
      title: string;
      city: string | null;
      country: string | null;
      startsAt: string | null;
      coverUrl: string | null;
      attendeeCount: number;
      connectionNames: string[];
      connectionAvatars: Array<string | null>;
    }>
  >([]);
  const [connectionEventsFeedLoading, setConnectionEventsFeedLoading] = useState(false);
  const [activeCurrentEvent, setActiveCurrentEvent] = useState<EventRecord | null>(null);
  const [activeCurrentGroup, setActiveCurrentGroup] = useState<ActiveGroupThreadRecord | null>(null);
  const [eventSettingsDraft, setEventSettingsDraft] = useState<EventSidebarSettingsDraft>({
    hasCapacity: false,
    capacity: "",
    showGuestList: true,
    guestsCanInvite: false,
  });
  const [activeEventOrganizer, setActiveEventOrganizer] = useState<SidebarProfilePreview | null>(null);
  const [activeEventConnectionMembers, setActiveEventConnectionMembers] = useState<SidebarProfilePreview[]>([]);
  const [activeEventConnectionCount, setActiveEventConnectionCount] = useState(0);
  const [activeGroupOrganizer, setActiveGroupOrganizer] = useState<SidebarProfilePreview | null>(null);
  const [activeGroupConnectionMembers, setActiveGroupConnectionMembers] = useState<SidebarProfilePreview[]>([]);
  const [activeGroupConnectionCount, setActiveGroupConnectionCount] = useState(0);

  useEffect(() => {
    if (!activeCurrentEvent) {
      setEventSettingsDraft({
        hasCapacity: false,
        capacity: "",
        showGuestList: true,
        guestsCanInvite: false,
      });
      return;
    }

    const capacityValue = activeCurrentEvent.capacity ?? activeCurrentEvent.maxMembers;
    setEventSettingsDraft({
      hasCapacity: typeof capacityValue === "number" && capacityValue > 0,
      capacity: typeof capacityValue === "number" && capacityValue > 0 ? String(capacityValue) : "",
      showGuestList: activeCurrentEvent.showGuestList !== false,
      guestsCanInvite: activeCurrentEvent.guestsCanInvite === true,
    });
  }, [activeCurrentEvent]);

  const buildInboxUrl = useCallback(
    (options?: { tab?: FilterTab | null; threadToken?: string | null; kind?: InboxKindFilter | null }) => {
      const nextParams = new URLSearchParams(searchParams.toString());
      const nextTab = options && "tab" in options ? options.tab ?? "all" : activeTab;
      const nextKind = options && "kind" in options ? options.kind ?? "connection" : kindFilter;

      nextParams.delete("mobile");

      if (!nextTab || nextTab === defaultInboxTabForKind(nextKind)) nextParams.delete("tab");
      else nextParams.set("tab", nextTab);

      if (!nextKind) {
        nextParams.delete("kind");
      } else if (nextKind === "connection" && nextTab !== "archived") {
        nextParams.delete("kind");
      } else {
        nextParams.set("kind", nextKind);
      }

      if (options && "threadToken" in options) {
        if (options.threadToken) nextParams.set("thread", options.threadToken);
        else nextParams.delete("thread");
      }

      const qs = nextParams.toString();
      return qs ? `/messages?${qs}` : "/messages";
    },
    [activeTab, kindFilter, searchParams]
  );

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  // The chat list mounts after the loading skeleton; effects that need it watch this state.
  const [chatScrollEl, setChatScrollEl] = useState<HTMLDivElement | null>(null);
  const setChatScrollNode = useCallback((node: HTMLDivElement | null) => {
    chatScrollRef.current = node;
    setChatScrollEl(node);
  }, []);
  const inboxFilterMenuRef = useRef<HTMLDivElement | null>(null);
  const connectionFeedRef = useRef<HTMLDivElement | null>(null);
  const messageRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const localReactionsByThreadRef = useRef<Record<string, Record<string, MessageReactionAggregate[]>>>({});
  const threadDraftsRef = useRef<Record<string, string>>({});
  const previousThreadsRef = useRef<Record<string, { updatedAt: string; unreadCount: number }>>({});
  const typingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const realtimeChatChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const threadLoadRequestIdRef = useRef(0);
  const suppressNextSkeletonRef = useRef(false);
  const typingLastSentAtRef = useRef(0);

  const buildAbsoluteUrl = useCallback((path: string) => {
    if (typeof window === "undefined") return path;
    return new URL(path, window.location.origin).toString();
  }, []);

  const copySidebarLink = useCallback(async (label: string, path: string) => {
    try {
      await navigator.clipboard.writeText(buildAbsoluteUrl(path));
      setThreadInfo(`${label} copied.`);
    } catch {
      setThreadError(`Could not copy ${label.toLowerCase()}.`);
    }
  }, [buildAbsoluteUrl]);

  const shareSidebarLink = useCallback(async (title: string, path: string, text: string) => {
    const url = buildAbsoluteUrl(path);
    try {
      if (navigator.share) {
        await navigator.share({ title, text, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setThreadInfo("Link copied.");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setThreadError("Could not share right now.");
    }
  }, [buildAbsoluteUrl]);

  const openEventCalendar = useCallback((event: EventRecord) => {
    const formatGoogleDate = (value: string) => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    const location = [event.venueName, event.city, event.country].filter(Boolean).join(", ");
    const params = new URLSearchParams({
      action: "TEMPLATE",
      text: event.title,
      dates: `${formatGoogleDate(event.startsAt)}/${formatGoogleDate(event.endsAt)}`,
      location,
      details: event.description ?? "",
    });
    if (typeof window !== "undefined") {
      window.open(`https://calendar.google.com/calendar/render?${params.toString()}`, "_blank", "noopener,noreferrer");
    }
  }, []);
  const typingTimeoutRef = useRef<number | null>(null);
  // Cache: connectionId → {messages, threadId, contexts, fetchedAt}
  const connMsgCacheRef = useRef<Map<string, { messages: Array<Record<string, unknown>>; threadId: string | null; contexts: ThreadContextItem[]; fetchedAt: number }>>(new Map());
  const CONN_CACHE_TTL_MS = 60_000; // 60s — stale after 1 min
  const composerLockReasonRef = useRef<string | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const inboxListScrollRef = useRef<HTMLDivElement | null>(null);
  const eventsFeedScrollRef = useRef<HTMLDivElement | null>(null);
  const eventsFeedPausedRef = useRef(false);
  const [eventsFeedPaused, setEventsFeedPaused] = useState(false);
  const [feedLightboxUrl, setFeedLightboxUrl] = useState<string | null>(null);
  const swipeGestureRef = useRef<{
    messageId: string;
    startX: number;
    startY: number;
    endX: number;
    endY: number;
  } | null>(null);

  const resolveAccessToken = useCallback(async () => {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const sessionRes = await supabase.auth.getSession();
      const accessToken = sessionRes.data.session?.access_token?.trim() ?? "";
      if (accessToken) return accessToken;

      const userRes = await supabase.auth.getUser();
      if (userRes.data.user) {
        const refreshed = await supabase.auth.refreshSession();
        const refreshedToken = refreshed.data.session?.access_token?.trim() ?? "";
        if (refreshedToken) return refreshedToken;
      }

      await wait(150);
    }

    throw new Error("Missing auth session token.");
  }, []);

  const loadOwnTeacherInquiryBlocks = useCallback(async () => {
    if (!meId) return [] as TeacherInfoBlock[];
    const rows = await fetchTeacherInfoBlocks(supabase, meId, { activeOnly: true });
    setShareInquiryBlocks(rows);
    return rows;
  }, [meId]);

  const refreshMessagingSummary = useCallback(async () => {
    try {
      const [rpc, authData] = await Promise.all([
        supabase.rpc("cx_sync_user_messaging_state"),
        supabase.auth.getUser(),
      ]);
      if (rpc.error) throw rpc.error;
      const data = asRecord(rpc.data);
      const viewerId = authData.data.user?.id ?? "";

      // Derive the correct plan limits from auth metadata (RPC may return stale/free-tier values)
      const userMeta = authData.data.user?.user_metadata;
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      const [profileRes, requestCountRes, eventCountRes, groupCountRes] = await Promise.all([
        supabase.from("profiles").select("verified,verified_label").eq("user_id", viewerId).maybeSingle(),
        viewerId
          ? supabase
              .from("connections")
              .select("id", { count: "exact", head: true })
              .eq("requester_id", viewerId)
              .gte("created_at", monthStart.toISOString())
          : Promise.resolve({ count: 0, error: null }),
        viewerId
          ? supabase
              .from("events")
              .select("id", { count: "exact", head: true })
              .eq("host_user_id", viewerId)
              .gte("created_at", monthStart.toISOString())
          : Promise.resolve({ count: 0, error: null }),
        viewerId
          ? supabase
              .from("groups")
              .select("id", { count: "exact", head: true })
              .eq("host_user_id", viewerId)
          : Promise.resolve({ count: 0, error: null }),
      ]);
      const isVerified = (profileRes.data as { verified?: boolean } | null)?.verified === true;
      const billingState = getBillingAccountState({ userMetadata: userMeta, isVerified });
      const planLimits = getPlanLimits(billingState.currentPlanId);
      const requestLimit = planLimits.connectionRequestsPerMonth ?? null;
      const requestsUsed = Number(requestCountRes.count) || 0;
      const eventCreated = Number(eventCountRes.count) || 0;
      const groupCreated = Number(groupCountRes.count) || 0;

      const summary: MessagingSummary = {
        plan: billingState.currentPlanId === "pro" ? "premium" : "free",
        activeCount: Number(data.activeCount) || 0,
        activeLimit: planLimits.activeChatThreadsPerMonth ?? 10,
        monthlyUsed: Number(data.monthlyUsed) || 0,
        monthlyLimit: planLimits.initiatedChatsPerMonth ?? 10,
        pendingCount: Number(data.pendingCount) || 0,
        cycleStart: asString(data.cycleStart) || null,
        cycleEnd: asString(data.cycleEnd) || null,
      };
      setMessagingSummary(summary);
      try { localStorage.setItem("cx_messaging_summary", JSON.stringify(summary)); } catch {}
      setThreadQuotaSummary((prev) => ({
        eventCreated,
        eventLimit: planLimits.eventsPerMonth ?? null,
        groupCreated,
        groupLimit: planLimits.privateGroupsTotal ?? null,
        eventJoined: prev?.eventJoined ?? 0,
        groupJoined: prev?.groupJoined ?? 0,
      }));
      const requestQuota = {
        used: requestsUsed,
        limit: requestLimit,
        remaining: requestLimit === null ? null : Math.max(0, requestLimit - requestsUsed),
      };
      setRequestQuotaSummary(requestQuota);
      try { localStorage.setItem("cx_request_quota_summary", JSON.stringify(requestQuota)); } catch {};
      return summary;
    } catch {
      setMessagingSummary((prev) => prev);
      setRequestQuotaSummary((prev) => prev);
      return null;
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setClockMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!activeThreadToken) return;
    if (!optimisticActivatedByThread[activeThreadToken]) return;
    const storedState = activeMeta?.messagingState ?? null;
    const persistedActivationReady = storedState === "active" && Boolean(activeMeta?.activationCycleEnd);
    const shouldClear = persistedActivationReady || (storedState !== null && storedState !== "active");
    if (!shouldClear) return;

    setOptimisticActivatedByThread((prev) => {
      if (!prev[activeThreadToken]) return prev;
      const next = { ...prev };
      delete next[activeThreadToken];
      return next;
    });
  }, [activeMeta?.activationCycleEnd, activeMeta?.messagingState, activeThreadToken, optimisticActivatedByThread]);

  useEffect(() => {
    if (!meId) {
      setMessagingSummary(null);
      setRequestQuotaSummary(null);
      return;
    }
    void refreshMessagingSummary();
  }, [meId, refreshMessagingSummary, reloadTick]);

  useEffect(() => {
    if (!meId) { setEventInvitations([]); return; }
    void (async () => {
      try {
        const sessionRes = await supabase.auth.getSession();
        const accessToken = sessionRes.data.session?.access_token?.trim() ?? "";
        if (!accessToken) return;
        const res = await fetch("/api/events/invitations", {
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        });
        const j = res.ok ? await res.json().catch(() => null) : null;
        if (j?.ok) setEventInvitations(j.invitations ?? []);
      } catch { /* best effort */ }
    })();
  }, [meId, reloadTick, supabase]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(LOCAL_REACTIONS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, Record<string, MessageReactionAggregate[]>> | null;
      if (parsed && typeof parsed === "object") {
        localReactionsByThreadRef.current = parsed;
        setLocalReactionsByThread(parsed);
      }
    } catch {
      // Ignore invalid local cache payloads.
    }
  }, []);

  useEffect(() => {
    localReactionsByThreadRef.current = localReactionsByThread;
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(LOCAL_REACTIONS_STORAGE_KEY, JSON.stringify(localReactionsByThread));
    } catch {
      // Ignore local storage failures.
    }
  }, [localReactionsByThread]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(LOCAL_MANUAL_UNREAD_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, true> | null;
      if (parsed && typeof parsed === "object") {
        setManualUnreadByThread(parsed);
      }
    } catch {
      // Ignore invalid local cache payloads.
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(LOCAL_MANUAL_UNREAD_STORAGE_KEY, JSON.stringify(manualUnreadByThread));
      window.dispatchEvent(new CustomEvent("cx:manual-unread-changed"));
    } catch {
      // Ignore local storage failures.
    }
  }, [manualUnreadByThread]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(LOCAL_THREAD_DRAFTS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, string> | null;
      if (parsed && typeof parsed === "object") {
        threadDraftsRef.current = parsed;
        setThreadDrafts(parsed);
      }
    } catch {
      // Ignore invalid local cache payloads.
    }
  }, []);

  useEffect(() => {
    threadDraftsRef.current = threadDrafts;
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(LOCAL_THREAD_DRAFTS_STORAGE_KEY, JSON.stringify(threadDrafts));
    } catch {
      // Ignore local storage failures.
    }
  }, [threadDrafts]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(LOCAL_ARCHIVED_THREADS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, true> | null;
      if (parsed && typeof parsed === "object") {
        setArchivedThreads(parsed);
      }
    } catch {
      // Ignore invalid local cache payloads.
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(LOCAL_ARCHIVED_THREADS_STORAGE_KEY, JSON.stringify(archivedThreads));
    } catch {
      // Ignore local storage failures.
    }
  }, [archivedThreads]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(LOCAL_MUTED_THREADS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, string> | null;
      if (parsed && typeof parsed === "object") {
        const now = Date.now();
        const cleaned = Object.fromEntries(Object.entries(parsed).filter(([, until]) => toTime(until) > now));
        setMutedUntilByThread(cleaned);
      }
    } catch {
      // Ignore invalid local cache payloads.
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(LOCAL_MUTED_THREADS_STORAGE_KEY, JSON.stringify(mutedUntilByThread));
    } catch {
      // Ignore local storage failures.
    }
  }, [mutedUntilByThread]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(LOCAL_PINNED_THREADS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, true> | null;
      if (parsed && typeof parsed === "object") {
        setPinnedThreads(parsed);
      }
    } catch {
      // Ignore invalid local cache payloads.
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(LOCAL_PINNED_THREADS_STORAGE_KEY, JSON.stringify(pinnedThreads));
    } catch {
      // Ignore local storage failures.
    }
  }, [pinnedThreads]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(LOCAL_PINNED_THREAD_MESSAGES_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, Array<{ id: string; text: string; senderName: string }>> | null;
      if (parsed && typeof parsed === "object") {
        setPinnedMessagesByThread(parsed);
      }
    } catch {
      // Ignore invalid local cache payloads.
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(LOCAL_PINNED_THREAD_MESSAGES_STORAGE_KEY, JSON.stringify(pinnedMessagesByThread));
    } catch {
      // Ignore local storage failures.
    }
  }, [pinnedMessagesByThread]);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && inboxFilterMenuRef.current && !inboxFilterMenuRef.current.contains(target)) {
        setInboxFilterMenuOpen(false);
      }
      const el = target instanceof Element ? target : null;
      if (!el?.closest('[data-thread-row-menu="true"]')) {
        setOpenThreadRowMenuId(null);
      }
    };

    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (event.key === "Escape") {
        setOpenMessageMenuId(null);
        setOpenThreadRowMenuId(null);
        setComposerEmojiOpen(false);
        setHoveredUnreadThreadId(null);
        if (reportOpen) setReportOpen(false);
        if (blockOpen) setBlockOpen(false);
        if (composeOpen) setComposeOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [blockOpen, composeOpen, reportOpen]);

  useEffect(() => {
    const currentMap: Record<string, { updatedAt: string; unreadCount: number }> = {};
    threads.forEach((thread) => {
      currentMap[thread.threadId] = {
        updatedAt: thread.updatedAt,
        unreadCount: thread.unreadCount,
      };
    });

	    const previous = previousThreadsRef.current;
	    const previousIds = Object.keys(previous);
	    if (previousIds.length > 0) {
      const changedIds = threads
        .filter((thread) => {
          const prev = previous[thread.threadId];
          if (!prev) return false;
          return toTime(thread.updatedAt) > toTime(prev.updatedAt) || thread.unreadCount > prev.unreadCount;
        })
        .map((thread) => thread.threadId);

	      if (changedIds.length > 0) {
        previousThreadsRef.current = currentMap;
	        setRecentlyUpdatedThreadIds((prev) => {
	          const next = { ...prev };
	          changedIds.forEach((id) => {
	            next[id] = true;
          });
          return next;
        });

	        const timer = window.setTimeout(() => {
	          setRecentlyUpdatedThreadIds((prev) => {
	            const next = { ...prev };
            changedIds.forEach((id) => {
              delete next[id];
            });
            return next;
          });
        }, 1200);

	        return () => window.clearTimeout(timer);
	      }
	    }

    previousThreadsRef.current = currentMap;
  }, [threads]);

  useEffect(() => {
    const unread = threads
      .filter((t) => t.threadId !== activeThreadToken)
      .reduce((sum, t) => sum + (t.unreadCount ?? 0), 0);
    document.title = unread > 0 ? `(${unread}) ConXion` : "ConXion";
    return () => { document.title = "ConXion"; };
  }, [threads, activeThreadToken]);

  useEffect(() => {
    setMutedUntilByThread((prev) => {
      const entries = Object.entries(prev);
      const next = entries.filter(([, until]) => toTime(until) > clockMs);
      if (next.length === entries.length) return prev;
      return Object.fromEntries(next);
    });
  }, [clockMs]);

  const loadThreadReactions = useCallback(
    async (params: { kind: ThreadKind; threadScopeId: string; viewerId: string; threadToken?: string }) => {
      if (!supportsSyncedMessageReactions(params.kind)) {
        setReactionsServerSupported(false);
        const nextMap = params.threadToken ? localReactionsByThreadRef.current[params.threadToken] ?? {} : {};
        setMessageReactions(nextMap);
        return false;
      }

      const res = await supabase
        .from("message_reactions")
        .select("message_id,reactor_id,emoji")
        .eq("thread_kind", params.kind)
        .eq("thread_id", params.threadScopeId)
        .limit(6000);

      if (res.error) {
        const lower = res.error.message.toLowerCase();
        const status = (res.error as { code?: string; status?: number }).status ?? 0;
        if (
          status === 400 ||
          status === 404 ||
          lower.includes("relation") ||
          lower.includes("schema cache") ||
          lower.includes("does not exist") ||
          lower.includes("could not find") ||
          lower.includes("column") ||
          lower.includes("permission denied")
        ) {
          setReactionsServerSupported(false);
          return false;
        }
        throw new Error(res.error.message);
      }

      setReactionsServerSupported(true);
      const nextMap = buildReactionAggregateMap((res.data ?? []) as MessageReactionDbRow[], params.viewerId);
      setMessageReactions(nextMap);
      if (params.threadToken) {
        setLocalReactionsByThread((prev) => ({ ...prev, [params.threadToken as string]: nextMap }));
      }
      return true;
    },
    []
  );

  const loadThreadByToken = useCallback(async (token: string, userId: string, options?: { keepNotice?: boolean; background?: boolean }) => {
    const requestId = ++threadLoadRequestIdRef.current;
    const isStale = () => threadLoadRequestIdRef.current !== requestId;
    let parsed = parseThreadToken(token);
    if (!parsed) return;
    let canonicalToken = token;

    const skipSkeleton = suppressNextSkeletonRef.current;
    suppressNextSkeletonRef.current = false;
    // Don't flash skeleton when reloading the same thread that's already visible
    const alreadyLoaded = activeMeta?.threadId === token ||
      (activeMeta?.connectionId && token === `conn:${activeMeta.connectionId}`) ||
      (activeMeta?.kind === "direct" && token === activeMeta.threadId);
    // background: refresh after an action in this thread. No skeleton, so the chat keeps its scroll position
    // (the skeleton swap left it at the top of the thread after Accept).
    if (!skipSkeleton && !alreadyLoaded && !options?.background) setThreadLoading(true);
    // A background refresh right after an action keeps its "Request cancelled." line on screen.
    if (!options?.keepNotice) {
      setThreadError(null);
      setThreadInfo(null);
    }
    setThreadDbSupported(true);
    setMessageReactions(localReactionsByThreadRef.current[token] ?? {});
    setActiveFallbackContext(null);

    try {
      if (parsed.kind === "trip") {
        const contextRes = await supabase
          .from("thread_contexts")
          .select("thread_id")
          .eq("context_tag", "trip_join_request")
          .contains("metadata", { trip_id: parsed.id })
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const contextThreadId =
          !contextRes.error && contextRes.data && typeof (contextRes.data as { thread_id?: unknown }).thread_id === "string"
            ? ((contextRes.data as { thread_id?: string }).thread_id ?? null)
            : null;
        if (isStale()) return;
        if (contextThreadId) {
          parsed = { kind: "direct", id: contextThreadId };
          canonicalToken = `direct:${contextThreadId}`;
        }
      }

      if (isStale()) return;
      if (canonicalToken !== token) {
        setActiveThreadToken(canonicalToken);
        router.replace(buildInboxUrl({ threadToken: canonicalToken }));
      }
      if (!parsed) return;

      const hydrateContextState = async (threadId: string | null) => {
        if (!threadId) return [] as ThreadContextItem[];
        const res = await supabase
          .from("thread_contexts")
          .select("id,thread_id,source_table,source_id,context_tag,status_tag,title,city,start_date,end_date,requester_id,recipient_id,metadata,created_at,updated_at")
          .eq("thread_id", threadId)
          .order("updated_at", { ascending: false })
          .limit(80);
        if (res.error) return [] as ThreadContextItem[];
        if (isStale()) return [] as ThreadContextItem[];
        let normalized = ((res.data ?? []) as ThreadContextRow[])
          .map((row) => normalizeThreadContextRow(row))
          .filter((row): row is ThreadContextItem => row !== null);

        const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const tripRequestIds = normalized
          .filter((row) => row.contextTag === "trip_join_request" && row.sourceId && UUID_RE.test(row.sourceId.trim()))
          .map((row) => row.sourceId.trim());

        if (tripRequestIds.length > 0) {
          const tripRequestRes = await supabase
            .from("trip_requests")
            .select("id,reason,note")
            .in("id", tripRequestIds);
          if (!tripRequestRes.error && !isStale()) {
            const tripRequestById = new Map(
              ((tripRequestRes.data ?? []) as Array<Record<string, unknown>>)
                .map((row) => {
                  const id = typeof row.id === "string" ? row.id : "";
                  if (!id) return null;
                  return [
                    id,
                    {
                      reason: asString(row.reason).trim(),
                      note: asString(row.note).trim(),
                    },
                  ] as const;
                })
                .filter((entry): entry is readonly [string, { reason: string; note: string }] => Boolean(entry))
            );

            normalized = normalized.map((row) => {
              if (row.contextTag !== "trip_join_request") return row;
              const tripRequest = tripRequestById.get(row.sourceId);
              if (!tripRequest) return row;
              return {
                ...row,
                metadata: {
                  ...row.metadata,
                  trip_join_reason: tripRequest.reason || row.metadata.trip_join_reason,
                  note: tripRequest.note || row.metadata.note,
                },
              };
            });
          }
        }

        const tripIds = Array.from(
          new Set(
            normalized
              .filter((row) => row.contextTag === "trip_join_request")
              .map((row) => asString(row.metadata.trip_id).trim())
              .filter(Boolean)
          )
        );

        if (tripIds.length > 0) {
          const tripsRes = await supabase
            .from("trips")
            .select("id,destination_city,destination_country,start_date,end_date")
            .in("id", tripIds);
          if (!tripsRes.error && !isStale()) {
            const tripById = new Map(
              ((tripsRes.data ?? []) as Array<Record<string, unknown>>)
                .map((row) => {
                  const id = asString(row.id).trim();
                  if (!id) return null;
                  return [
                    id,
                    {
                      city: asString(row.destination_city).trim(),
                      country: asString(row.destination_country).trim(),
                      startDate: asString(row.start_date).trim(),
                      endDate: asString(row.end_date).trim(),
                    },
                  ] as const;
                })
                .filter((entry): entry is readonly [string, { city: string; country: string; startDate: string; endDate: string }] => Boolean(entry))
            );

            normalized = normalized.map((row) => {
              if (row.contextTag !== "trip_join_request") return row;
              const tripId = asString(row.metadata.trip_id).trim();
              const trip = tripById.get(tripId);
              if (!trip) return row;
              const cityLabel = [trip.city, trip.country].filter(Boolean).join(", ");
              return {
                ...row,
                title: "Join Trip",
                city: cityLabel || row.city,
                startDate: trip.startDate || row.startDate,
                endDate: trip.endDate || row.endDate,
              };
            });
          }
        }

        const hostingRequestIds = normalized
          .filter((row) => row.contextTag === "hosting_request" && row.sourceId && UUID_RE.test(row.sourceId.trim()))
          .map((row) => row.sourceId.trim());

        if (hostingRequestIds.length > 0) {
          const hostingRequestRes = await supabase
            .from("hosting_requests")
            .select("id,request_type,reason,message")
            .in("id", hostingRequestIds);
          if (!hostingRequestRes.error && !isStale()) {
            const hostingRequestById = new Map(
              ((hostingRequestRes.data ?? []) as Array<Record<string, unknown>>)
                .map((row) => {
                  const id = typeof row.id === "string" ? row.id : "";
                  if (!id) return null;
                  return [
                    id,
                    {
                      requestType: asString(row.request_type).trim(),
                      reason: asString(row.reason).trim(),
                      message: asString(row.message).trim(),
                    },
                  ] as const;
                })
                .filter((entry): entry is readonly [string, { requestType: string; reason: string; message: string }] => Boolean(entry))
            );

            normalized = normalized.map((row) => {
              if (row.contextTag !== "hosting_request") return row;
              const hostingRequest = hostingRequestById.get(row.sourceId);
              if (!hostingRequest) return row;
              return {
                ...row,
                metadata: {
                  ...row.metadata,
                  request_type: hostingRequest.requestType || row.metadata.request_type,
                  reason: hostingRequest.reason || row.metadata.reason,
                  message: hostingRequest.message || row.metadata.message,
                },
              };
            });
          }
        }

        setThreadContextsByDbId((prev) => ({ ...prev, [threadId]: normalized }));
        return normalized;
      };

      if (parsed && parsed.kind === "connection") {
        const parsedConnectionId = parsed.id;
        const visibleRows = await fetchVisibleConnections(supabase, userId);
        if (isStale()) return;
        const row = visibleRows.find(
          (item) =>
            item.id === parsedConnectionId &&
            (item.is_visible_in_messages || item.is_incoming_pending || item.is_outgoing_pending)
        );
        if (!row) throw new Error("This conversation is not available.");

        const profileRes = await supabase
          .from("profiles")
          .select("user_id,display_name,avatar_url,city,country")
          .eq("user_id", row.other_user_id)
          .maybeSingle();
        const profile = (profileRes.data ?? null) as ProfileRow | null;

        // Use service-role API to load ALL messages for this connection (bypasses RLS)
        // and get the canonical thread ID in one call.
        let threadId: string | null = null;
        let previousLastReadAt: string | null = null;
        let allMessagesFromApi: Array<Record<string, unknown>> = [];
        let apiContextsFromApi: ThreadContextItem[] = [];
        try {
          const cached = connMsgCacheRef.current.get(row.id);
          if (cached && Date.now() - cached.fetchedAt < CONN_CACHE_TTL_MS) {
            allMessagesFromApi = cached.messages;
            threadId = cached.threadId;
            apiContextsFromApi = cached.contexts;
          } else {
            const tok = await resolveAccessToken();
            if (tok) {
              const apiRes = await fetch(`/api/connections/${encodeURIComponent(row.id)}/messages`, {
                headers: { Authorization: `Bearer ${tok}` },
              });
              const apiJson = await apiRes.json() as { ok: boolean; messages?: Array<Record<string, unknown>>; threadId?: string | null; contexts?: Array<Record<string, unknown>> };
              if (apiJson.ok) {
                allMessagesFromApi = apiJson.messages ?? [];
                threadId = apiJson.threadId ?? null;
                if (apiJson.contexts?.length) {
                  apiContextsFromApi = (apiJson.contexts as ThreadContextRow[])
                    .map((r) => normalizeThreadContextRow(r))
                    .filter((r): r is ThreadContextItem => r !== null);
                }
                connMsgCacheRef.current.set(row.id, { messages: allMessagesFromApi, threadId, contexts: apiContextsFromApi, fetchedAt: Date.now() });
              } else {
                console.error("[MSG_API] error response:", apiJson);
              }
            }
          }
        } catch (e) { console.error("[MSG_API] fetch error:", e); }
        if (isStale()) return;

        // Fallback: try direct DB query if API didn't return a threadId (may 403 on RLS — non-critical)
        if (!threadId) {
          const threadRes = await supabase.from("threads").select("id").eq("connection_id", row.id).maybeSingle();
          if (!threadRes.error && threadRes.status !== 403) {
            threadId = (threadRes.data as { id?: string } | null)?.id ?? null;
            if (!threadId) {
              const createThreadRes = await supabase
                .from("threads")
                .insert({ thread_type: "connection", connection_id: row.id, created_by: userId, last_message_at: new Date().toISOString() })
                .select("id").single();
              if (!createThreadRes.error) threadId = (createThreadRes.data as { id?: string } | null)?.id ?? null;
            }
          }
        }

        let contexts: ThreadContextItem[] = apiContextsFromApi;
        let participantState: ThreadParticipantDbRow | null = null;
        if (threadId) {
          const participantRes = await supabase
            .from("thread_participants")
            .select("last_read_at,messaging_state,activated_at,activation_cycle_start,activation_cycle_end,archived_at")
            .eq("thread_id", threadId)
            .eq("user_id", userId)
            .maybeSingle();
          if (!participantRes.error) {
            const participantRow = participantRes.data as ThreadParticipantDbRow | null;
            previousLastReadAt = participantRow?.last_read_at ?? null;
            participantState = participantRow;
          }

          const peerParticipantRes = await supabase
            .from("thread_participants")
            .select("last_read_at")
            .eq("thread_id", threadId)
            .eq("user_id", row.other_user_id)
            .maybeSingle();
          if (!peerParticipantRes.error) {
            const peerParticipant = peerParticipantRes.data as { last_read_at?: string | null } | null;
            setActivePeerLastReadAt(peerParticipant?.last_read_at ?? null);
          } else {
            setActivePeerLastReadAt(null);
          }

          const hydrated = await hydrateContextState(threadId);
          const hydratedIds = new Set(hydrated.map((c) => c.id));
          contexts = [...hydrated, ...apiContextsFromApi.filter((c) => !hydratedIds.has(c.id))];

          // Background: find orphaned direct threads for this user pair and merge them
          // into this connection thread so that entitlement (from activities) transfers over.
          const otherUid = row.other_user_id as string;
          void (async () => {
            try {
              // Find thread_contexts where this user is requester/recipient paired with otherUid,
              // pointing at a thread different from the current connection thread.
              const ctxRes = await supabase
                .from("thread_contexts")
                .select("thread_id,requester_id,recipient_id")
                .or(`requester_id.eq.${userId},recipient_id.eq.${userId}`)
                .limit(50);
              if (ctxRes.error || !ctxRes.data?.length) return;
              // Filter to contexts involving otherUid on the other side
              const candidateThreadIds = (ctxRes.data as Array<{ thread_id: string; requester_id: string | null; recipient_id: string | null }>)
                .filter((c) => c.requester_id === otherUid || c.recipient_id === otherUid)
                .map((c) => c.thread_id)
                .filter((id) => id && id !== threadId);
              const uniqueCandidates = [...new Set(candidateThreadIds)];
              if (!uniqueCandidates.length) return;

              // Among candidates, find ones that are direct threads
              const directInfoRes = await supabase
                .from("threads")
                .select("id,thread_type")
                .in("id", uniqueCandidates)
                .eq("thread_type", "direct");
              if (directInfoRes.error || !directInfoRes.data?.length) return;

              const tok = await resolveAccessToken();
              if (!tok) return;
              let merged = false;
              for (const dt of directInfoRes.data as Array<{ id: string; thread_type: string }>) {
                // Merge orphaned direct thread into this connection thread
                // (merge API will reject with 409 if source has messages — safe guard)
                const mergeRes = await fetch("/api/threads/merge", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
                  body: JSON.stringify({ sourceThreadId: dt.id, targetThreadId: threadId }),
                });
                if (mergeRes.ok) merged = true;
              }
              // After merge, re-check entitlement so chat unlocks without requiring a refresh
              if (merged && threadId) {
                const entRes = await supabase.rpc("cx_get_thread_entitlement", { p_thread_id: threadId, p_user_id: userId });
                if (!entRes.error) {
                  const row2 = Array.isArray(entRes.data) ? (entRes.data[0] ?? null) : (entRes.data ?? null);
                  if (row2) {
                    const r2 = row2 as { effective_status: string; opens_at: string; expires_at: string };
                    setActiveThreadEntitlement({ effectiveStatus: r2.effective_status, opensAt: r2.opens_at, expiresAt: r2.expires_at });
                  }
                }
              }
            } catch {}
          })();
        } else {
          setActivePeerLastReadAt(null);
        }
        if (isStale()) return;
        setActiveLastReadAt(previousLastReadAt);

        const fallbackStatusTag: ThreadStatusTag =
          row.status === "pending"
            ? "pending"
            : row.status === "accepted"
            ? "accepted"
            : row.status === "declined"
            ? "declined"
            : row.status === "cancelled"
            ? "cancelled"
            : "active";
        const fallbackContextTag: ThreadContextTag = fallbackStatusTag === "active" ? "regular_chat" : "connection_request";
        // Store contexts so activeThreadContexts memo can find them even when threadId is null
        if (contexts.length > 0) {
          const ctxKey = threadId ?? token;
          setThreadContextsByDbId((prev) => ({ ...prev, [ctxKey]: contexts }));
        }
        const primaryContext = contexts.find((ctx) => isLivePendingContext(ctx)) ?? contexts[0] ?? null;
        const hasAcceptedInteraction = contexts.some(
          (ctx) => isChatUnlockingContext(ctx)
        );
        if (!primaryContext && fallbackContextTag === "connection_request") {
          setActiveFallbackContext({
            id: `fallback-connection-${row.id}`,
            threadId: threadId ?? token,
            sourceTable: "connections",
            sourceId: row.id,
            contextTag: fallbackContextTag,
            statusTag: fallbackStatusTag,
            title: "Connection request",
            city: [profile?.city ?? "", profile?.country ?? ""].filter(Boolean).join(", ") || null,
            startDate: null,
            endDate: null,
            requesterId: row.requester_id,
            recipientId: row.target_id,
            metadata: {},
            updatedAt: row.created_at ?? new Date().toISOString(),
            createdAt: row.created_at ?? new Date().toISOString(),
          });
        }
        if (isStale()) return;

        setActiveMeta({
          kind: "connection",
          contextTag: primaryContext?.contextTag ?? fallbackContextTag,
          statusTag: primaryContext?.statusTag ?? fallbackStatusTag,
          title: profile?.display_name ?? "Connection",
          subtitle: [profile?.city ?? "", profile?.country ?? ""].filter(Boolean).join(", ") || "Connection",
          avatarUrl: profile?.avatar_url ?? null,
          badge: "Connection",
          otherUserId: row.other_user_id,
          connectionId: row.id,
          tripId: row.trip_id ?? null,
          threadId,
          messagingState: normalizeMessagingState(participantState?.messaging_state, participantState?.archived_at ? "archived" : "inactive"),
          activatedAt: participantState?.activated_at ?? null,
          activationCycleStart: participantState?.activation_cycle_start ?? null,
          activationCycleEnd: participantState?.activation_cycle_end ?? null,
          hasAcceptedInteraction,
          isRelationshipPending: isPendingLikeStatus(primaryContext?.statusTag ?? fallbackStatusTag) && !hasAcceptedInteraction,
          serviceInquiryId: null,
          serviceInquiryRequesterId: null,
          serviceInquiryRecipientId: null,
          serviceInquiryFollowupUsed: false,
        });
        // allMessagesFromApi already contains all messages from both tables via service role
        const allMsgsSorted: MessageItem[] = allMessagesFromApi.map((m) => ({
          id: typeof m.id === "string" ? m.id : crypto.randomUUID(),
          senderId: typeof m.sender_id === "string" ? m.sender_id : "",
          body: typeof m.body === "string" ? m.body : "",
          messageType: (typeof m.message_type === "string" ? m.message_type : "text") as "text" | "system" | "request",
          contextTag: (typeof m.context_tag === "string" ? m.context_tag : "regular_chat") as ThreadContextTag,
          statusTag: (typeof m.status_tag === "string" ? m.status_tag : "active") as ThreadStatusTag,
          metadata: (typeof m.metadata === "object" && m.metadata !== null ? m.metadata : {}) as Record<string, unknown>,
          createdAt: typeof m.created_at === "string" ? m.created_at : "",
          status: "sent" as const,
        }));
        setActiveMessages(allMsgsSorted);
        if (threadId) {
          await supabase.from("thread_participants")
            .update({ last_read_at: new Date().toISOString() })
            .eq("thread_id", threadId)
            .eq("user_id", userId)
            .then(() => null, () => null);
          if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cx:manual-unread-changed"));
        }
        if (isStale()) return;
        await loadThreadReactions({
          kind: "connection",
          threadScopeId: row.id,
          viewerId: userId,
          threadToken: token,
        });
        return;
      }

      if (parsed.kind === "trip") {
        const tripRes = await supabase
          .from("trips")
          .select("id,user_id,destination_city,destination_country,start_date,end_date")
          .eq("id", parsed.id)
          .maybeSingle();
        if (tripRes.error) throw new Error(tripRes.error.message);
        if (isStale()) return;
        const trip = (tripRes.data ?? null) as TripRow & { user_id?: string } | null;
        if (!trip?.id) throw new Error("Trip thread not found.");

        let allowed = trip.user_id === userId;
        if (!allowed) {
          const reqRes = await supabase
            .from("trip_requests")
            .select("id")
            .eq("trip_id", parsed.id)
            .eq("requester_id", userId)
            .eq("status", "accepted")
            .maybeSingle();
          allowed = Boolean(reqRes.data);
        }
        if (!allowed) throw new Error("You do not have access to this trip thread.");

        const existingThreadRes = await supabase.from("threads").select("id").eq("trip_id", parsed.id).maybeSingle();
        if (
          existingThreadRes.error &&
          (existingThreadRes.error.message.toLowerCase().includes("relation") ||
            existingThreadRes.error.message.toLowerCase().includes("schema cache"))
        ) {
          setThreadDbSupported(false);
          setActiveLastReadAt(null);
          setActiveMeta({
            kind: "trip",
            contextTag: "trip_join_request",
            statusTag: "active",
            title: trip.destination_city ? `Trip to ${trip.destination_city}` : "Trip chat",
            subtitle: parseTripLabel(trip),
            avatarUrl: null,
          badge: "Trip",
          otherUserId: null,
          connectionId: null,
          tripId: trip.id ?? null,
          threadId: null,
          serviceInquiryId: null,
          serviceInquiryRequesterId: null,
          serviceInquiryRecipientId: null,
          serviceInquiryFollowupUsed: false,
        });
          setActiveMessages([]);
          setThreadLoading(false);
          return;
        }
        if (existingThreadRes.error) throw new Error(existingThreadRes.error.message);
        if (isStale()) return;

        let threadId = (existingThreadRes.data as { id?: string } | null)?.id ?? null;
        let previousLastReadAt: string | null = null;
        let participantState: ThreadParticipantDbRow | null = null;
        if (!threadId) {
          const createThreadRes = await supabase
            .from("threads")
            .insert({
              thread_type: "trip",
              trip_id: parsed.id,
              created_by: userId,
              last_message_at: new Date().toISOString(),
            })
            .select("id")
            .single();
          if (createThreadRes.error) throw new Error(createThreadRes.error.message);
          threadId = (createThreadRes.data as { id?: string } | null)?.id ?? null;
        }

        let contexts: ThreadContextItem[] = [];
        if (threadId) {
          const participantRes = await supabase
            .from("thread_participants")
            .select("last_read_at,messaging_state,activated_at,activation_cycle_start,activation_cycle_end,archived_at")
            .eq("thread_id", threadId)
            .eq("user_id", userId)
            .maybeSingle();
          if (!participantRes.error) {
            const participantRow = participantRes.data as ThreadParticipantDbRow | null;
            previousLastReadAt = participantRow?.last_read_at ?? null;
            participantState = participantRow;
          }
          contexts = await hydrateContextState(threadId);
        }
        if (isStale()) return;

        const tripMsgRes = threadId
          ? await supabase
              .from("thread_messages")
              .select("id,sender_id,body,message_type,context_tag,status_tag,metadata,created_at")
              .eq("thread_id", threadId)
              .order("created_at", { ascending: true })
              .limit(1000)
          : { data: [], error: null };
        if (tripMsgRes.error) throw new Error(tripMsgRes.error.message);
        if (isStale()) return;

        const primaryContext = contexts.find((ctx) => isLivePendingContext(ctx)) ?? contexts[0] ?? null;
        setActivePeerLastReadAt(null);
        setActiveLastReadAt(previousLastReadAt);
        setActiveMeta({
          kind: "trip",
          contextTag: primaryContext?.contextTag ?? "trip_join_request",
          statusTag: primaryContext?.statusTag ?? "active",
          title: trip.destination_city ? `Trip to ${trip.destination_city}` : "Trip chat",
          subtitle: parseTripLabel(trip),
          avatarUrl: null,
          badge: "Trip",
          otherUserId: null,
          connectionId: null,
          tripId: trip.id ?? null,
          threadId,
          messagingState: normalizeMessagingState(participantState?.messaging_state, participantState?.archived_at ? "archived" : "inactive"),
          activatedAt: participantState?.activated_at ?? null,
          activationCycleStart: participantState?.activation_cycle_start ?? null,
          activationCycleEnd: participantState?.activation_cycle_end ?? null,
          hasAcceptedInteraction: contexts.some((ctx) => isChatUnlockingContext(ctx)),
          isRelationshipPending:
            isPendingLikeStatus(primaryContext?.statusTag ?? "active") &&
            !contexts.some((ctx) => isChatUnlockingContext(ctx)),
          serviceInquiryId: null,
          serviceInquiryRequesterId: null,
          serviceInquiryRecipientId: null,
          serviceInquiryFollowupUsed: false,
        });
        setActiveMessages(
          ((tripMsgRes.data ?? []) as Array<Record<string, unknown>>).map((m) => ({
            id: typeof m.id === "string" ? m.id : crypto.randomUUID(),
            senderId: typeof m.sender_id === "string" ? m.sender_id : "",
            body: typeof m.body === "string" ? m.body : "",
            messageType: normalizeMessageType(typeof m.message_type === "string" ? m.message_type : null),
            contextTag: normalizeContextTag(typeof m.context_tag === "string" ? m.context_tag : null),
            statusTag: normalizeStatusTag(typeof m.status_tag === "string" ? m.status_tag : null, "active"),
            metadata: parseContextMetadata(m.metadata),
            createdAt: typeof m.created_at === "string" ? m.created_at : "",
            status: "sent",
          }))
        );
        if (threadId) {
          await supabase.from("thread_participants")
            .update({ last_read_at: new Date().toISOString() })
            .eq("thread_id", threadId)
            .eq("user_id", userId)
            .then(() => null, () => null);
          if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cx:manual-unread-changed"));
          if (isStale()) return;
          await loadThreadReactions({
            kind: "trip",
            threadScopeId: threadId,
            viewerId: userId,
            threadToken: token,
          });
        }
        return;
      }

      if (parsed.kind === "direct") {
        const threadRes = await supabase
          .from("threads")
          .select("id,thread_type,direct_user_low,direct_user_high")
          .eq("id", parsed.id)
          .maybeSingle();
        if (threadRes.error) throw new Error(threadRes.error.message);
        if (isStale()) return;
        const thread = (threadRes.data ?? null) as ThreadDbRow | null;
        if (!thread?.id || thread.thread_type !== "direct") throw new Error("Direct chat not found.");

        let otherUserId = (thread.direct_user_low === userId ? thread.direct_user_high : thread.direct_user_low) ?? null;
        const memberRes = await supabase
          .from("thread_participants")
          .select("user_id,last_read_at,messaging_state,activated_at,activation_cycle_start,activation_cycle_end,archived_at")
          .eq("thread_id", thread.id)
          .in("user_id", [userId, otherUserId].filter(Boolean) as string[]);

        if (memberRes.error) throw new Error(memberRes.error.message);
        if (isStale()) return;
        const participantRows = (memberRes.data ?? []) as ThreadParticipantDbRow[];
        const meParticipant = participantRows.find((row) => row.user_id === userId);

        if (!otherUserId) {
          otherUserId = participantRows.find((row) => row.user_id && row.user_id !== userId)?.user_id ?? null;
        }
        // Fallback: thread created without direct_user_low/high or thread_participants.
        // Derive peer from thread_contexts — also serves as access verification.
        let isInContextAsParticipant = false;
        if (!otherUserId) {
          const ctxFallback = await supabase
            .from("thread_contexts")
            .select("requester_id,recipient_id")
            .eq("thread_id", thread.id)
            .limit(5);
          const ctxRows = (ctxFallback.data ?? []) as Array<{ requester_id?: string | null; recipient_id?: string | null }>;
          for (const ctx of ctxRows) {
            if (ctx.requester_id === userId || ctx.recipient_id === userId) isInContextAsParticipant = true;
            if (!otherUserId) {
              if (ctx.requester_id && ctx.requester_id !== userId) { otherUserId = ctx.requester_id; }
              else if (ctx.recipient_id && ctx.recipient_id !== userId) { otherUserId = ctx.recipient_id; }
            }
          }
        }

        if (!meParticipant && !isInContextAsParticipant) throw new Error("You do not have access to this chat.");

        // Core principle: one thread per user pair. Check for accepted connection FIRST
        // before loading messages/profile/contexts to avoid a visible double-render.
        if (otherUserId) {
          const connectionRes = await supabase
            .from("connections")
            .select("id")
            .eq("status", "accepted")
            .or(`and(requester_id.eq.${userId},target_id.eq.${otherUserId}),and(requester_id.eq.${otherUserId},target_id.eq.${userId})`)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (isStale()) return;
          const connectionData = (connectionRes.data ?? null) as { id?: string } | null;
          if (connectionData?.id) {
            const connToken = `conn:${connectionData.id}`;
            router.replace(`/messages?thread=${encodeURIComponent(connToken)}`);
            // Mark that next load is a silent redirect continuation — suppress skeleton on re-entry.
            suppressNextSkeletonRef.current = true;
            return;
          }
        }

        const [profileRes, messagesRes] = await Promise.all([
          otherUserId
            ? supabase
                .from("profiles")
                .select("user_id,display_name,avatar_url,city,country")
                .eq("user_id", otherUserId)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
          supabase
            .from("thread_messages")
            .select("id,sender_id,body,message_type,context_tag,status_tag,metadata,created_at")
            .eq("thread_id", thread.id)
            .order("created_at", { ascending: true })
            .limit(1000),
        ]);
        if (messagesRes.error) throw new Error(messagesRes.error.message);
        if (isStale()) return;
        const profile = (profileRes.data ?? null) as ProfileRow | null;
        const contexts = await hydrateContextState(thread.id);
        if (isStale()) return;

        const messagesForThread = (messagesRes.data ?? []) as unknown[];

        if (messagesForThread.length === 0 && otherUserId) {
          // Look for a better sibling thread for this user pair in the DB
          const siblingRes = await supabase
            .from("thread_participants")
            .select("thread_id")
            .eq("user_id", userId)
            .limit(200);

          if (!isStale() && !siblingRes.error && siblingRes.data?.length) {
            const myThreadIds = (siblingRes.data as Array<{ thread_id?: string | null }>)
              .map((r) => r.thread_id ?? "").filter((id) => id && id !== thread.id);
            if (myThreadIds.length > 0) {
              const otherSiblingRes = await supabase
                .from("thread_participants")
                .select("thread_id")
                .eq("user_id", otherUserId)
                .in("thread_id", myThreadIds.slice(0, 100));
              const sharedId = (!isStale() && !otherSiblingRes.error && otherSiblingRes.data?.length)
                ? (otherSiblingRes.data as Array<{ thread_id?: string | null }>)[0]?.thread_id ?? null
                : null;
              if (sharedId && !isStale()) {
                // Get thread type to build correct token
                const siblingThreadRes = await supabase
                  .from("threads")
                  .select("id,thread_type,connection_id")
                  .eq("id", sharedId)
                  .maybeSingle();
                if (!isStale() && !siblingThreadRes.error && siblingThreadRes.data) {
                  const sib = siblingThreadRes.data as { id?: string; thread_type?: string; connection_id?: string | null };
                  const sibToken = sib.thread_type === "connection" && sib.connection_id
                    ? `conn:${sib.connection_id}`
                    : `direct:${sib.id}`;
                  // Background merge: move contexts to sibling, delete orphan
                  const resolveTokenFn = resolveAccessToken;
                  void (async () => {
                    try {
                      const authToken = await resolveTokenFn();
                      await fetch("/api/threads/merge", {
                        method: "POST",
                        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
                        body: JSON.stringify({ sourceThreadId: thread.id, targetThreadId: sharedId }),
                      });
                    } catch { /* non-fatal */ }
                  })();
                  router.replace(`/messages?thread=${encodeURIComponent(sibToken)}`);
                  return;
                }
              }
            }
          }
        }

        const primaryContext = contexts.find((ctx) => isLivePendingContext(ctx)) ?? contexts[0] ?? null;
        const connectionContext = contexts.find((ctx) => ctx.sourceTable === "connections");
        const resolvedConnectionId = connectionContext?.sourceId ?? null;
        const tripContext = contexts.find((ctx) => ctx.contextTag === "trip_join_request");
        const serviceInquiryContext = contexts.find((ctx) => ctx.contextTag === "service_inquiry") ?? null;
        const hasAcceptedInteraction = contexts.some((ctx) => isChatUnlockingContext(ctx));
        const tripIdFromContext =
          typeof tripContext?.metadata?.trip_id === "string" && tripContext.metadata.trip_id.length > 0
            ? tripContext.metadata.trip_id
            : null;
        setActiveLastReadAt(meParticipant?.last_read_at ?? null);
        setActivePeerLastReadAt(participantRows.find((row) => row.user_id === otherUserId)?.last_read_at ?? null);

        setActiveMeta({
          kind: "direct",
          contextTag: primaryContext?.contextTag ?? "regular_chat",
          statusTag: primaryContext?.statusTag ?? "active",
          title: profile?.display_name ?? "Direct chat",
          subtitle: [profile?.city ?? "", profile?.country ?? ""].filter(Boolean).join(", ") || "Member chat",
          avatarUrl: profile?.avatar_url ?? null,
          badge: contextGroupLabel(primaryContext?.contextTag ?? "regular_chat"),
          otherUserId,
          connectionId: resolvedConnectionId,
          tripId: tripIdFromContext,
          threadId: thread.id,
          messagingState: normalizeMessagingState(meParticipant?.messaging_state, meParticipant?.archived_at ? "archived" : "inactive"),
          activatedAt: meParticipant?.activated_at ?? null,
          activationCycleStart: meParticipant?.activation_cycle_start ?? null,
          activationCycleEnd: meParticipant?.activation_cycle_end ?? null,
          hasAcceptedInteraction,
          isRelationshipPending: isPendingLikeStatus(primaryContext?.statusTag ?? "active") && !hasAcceptedInteraction,
          serviceInquiryId: serviceInquiryContext?.sourceId ?? null,
          serviceInquiryRequesterId: serviceInquiryContext?.requesterId ?? null,
          serviceInquiryRecipientId: serviceInquiryContext?.recipientId ?? null,
          serviceInquiryFollowupUsed: Boolean(serviceInquiryContext?.metadata.requester_followup_used),
        });
        setActiveMessages(
          ((messagesRes.data ?? []) as Array<Record<string, unknown>>).map((m) => ({
            id: typeof m.id === "string" ? m.id : crypto.randomUUID(),
            senderId: typeof m.sender_id === "string" ? m.sender_id : "",
            body: typeof m.body === "string" ? m.body : "",
            messageType: normalizeMessageType(typeof m.message_type === "string" ? m.message_type : null),
            contextTag: normalizeContextTag(typeof m.context_tag === "string" ? m.context_tag : null),
            statusTag: normalizeStatusTag(typeof m.status_tag === "string" ? m.status_tag : null, "active"),
            metadata: parseContextMetadata(m.metadata),
            createdAt: typeof m.created_at === "string" ? m.created_at : "",
            status: "sent",
          }))
        );
        await supabase.from("thread_participants")
          .update({ last_read_at: new Date().toISOString() })
          .eq("thread_id", thread.id)
          .eq("user_id", userId)
          .then(() => null, () => null);
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cx:manual-unread-changed"));
        if (isStale()) return;
        await loadThreadReactions({
          kind: "direct",
          threadScopeId: thread.id,
          viewerId: userId,
          threadToken: token,
        });
        return;
      }

      if (parsed.kind === "group") {
        setActiveCurrentEvent(null);
        const threadRes = await supabase
          .from("threads")
          .select("id,thread_type,group_id")
          .eq("group_id", parsed.id)
          .maybeSingle();
        if (threadRes.error) throw new Error(threadRes.error.message);
        if (isStale()) return;
        const thread = (threadRes.data ?? null) as (ThreadDbRow & { group_id?: string | null }) | null;
        if (!thread?.id || thread.thread_type !== "group") throw new Error("Group chat not found.");

        const [memberRes, groupRes, messagesRes] = await Promise.all([
          supabase
            .from("thread_participants")
            .select("last_read_at,messaging_state,activated_at,activation_cycle_start,activation_cycle_end,archived_at")
            .eq("thread_id", thread.id)
            .eq("user_id", userId)
            .maybeSingle(),
          supabase
            .from("groups")
            .select("id,host_user_id,title,description,chat_mode,city,country,cover_url,cover_status,max_members,invite_token,status,created_at,updated_at")
            .eq("id", parsed.id)
            .maybeSingle(),
          supabase
            .from("thread_messages")
            .select("id,sender_id,body,message_type,context_tag,status_tag,metadata,created_at")
            .eq("thread_id", thread.id)
            .order("created_at", { ascending: true })
            .limit(1200),
        ]);
        if (messagesRes.error) throw new Error(messagesRes.error.message);
        if (isStale()) return;
        if (memberRes.error || !memberRes.data) {
          throw new Error("You do not have access to this group chat.");
        }

        const groupRecord = mapGroupRows(groupRes.data ? [groupRes.data] : [])[0] ?? null;
        if (!groupRecord) throw new Error("Group not found.");
        const groupTitle = groupRecord.title;
        const groupCity = groupRecord.city ?? "";
        const groupCountry = groupRecord.country ?? "";
        const groupChatMode: GroupChatMode = groupRecord.chatMode;
        const isGroupHost = groupRecord.hostUserId === userId;
        const groupComposerCanPost = isGroupHost || groupChatMode === "discussion";
        const groupLocation = [groupCity, groupCountry].filter(Boolean).join(", ");
        const meParticipant = memberRes.data as ThreadParticipantDbRow;
        if (!isStale()) {
          setActiveCurrentGroup({
            ...groupRecord,
            isHost: isGroupHost,
          });
        }
        const contexts = await hydrateContextState(thread.id);
        if (isStale()) return;
        const primaryContext = contexts.find((ctx) => isLivePendingContext(ctx)) ?? contexts[0] ?? null;
        const hasAcceptedInteraction = contexts.some((ctx) => isChatUnlockingContext(ctx));
        setActiveLastReadAt(meParticipant.last_read_at ?? null);
        setActivePeerLastReadAt(null);

        setActiveMeta({
          kind: "group",
          contextTag: primaryContext?.contextTag ?? "regular_chat",
          statusTag: primaryContext?.statusTag ?? "active",
          title: groupTitle,
          subtitle: groupLocation || "Private Group",
          avatarUrl: groupRecord.coverUrl,
          badge: "Group",
          otherUserId: null,
          connectionId: null,
          tripId: null,
          eventId: null,
          threadId: thread.id,
          messagingState: normalizeMessagingState(meParticipant?.messaging_state, meParticipant?.archived_at ? "archived" : "inactive"),
          activatedAt: meParticipant?.activated_at ?? null,
          activationCycleStart: meParticipant?.activation_cycle_start ?? null,
          activationCycleEnd: meParticipant?.activation_cycle_end ?? null,
          hasAcceptedInteraction,
          isRelationshipPending: false,
          serviceInquiryId: null,
          serviceInquiryRequesterId: null,
          serviceInquiryRecipientId: null,
          serviceInquiryFollowupUsed: false,
          groupId: parsed.id,
          groupChatMode,
          canPostToGroupThread: groupComposerCanPost,
          isGroupHost,
          eventAccessType: null,
          eventChatMode: null,
          canPostToEventThread: undefined,
          isEventHost: false,
        });
        setActiveMessages(
          ((messagesRes.data ?? []) as Array<Record<string, unknown>>).map((m) => ({
            id: typeof m.id === "string" ? m.id : crypto.randomUUID(),
            senderId: typeof m.sender_id === "string" ? m.sender_id : "",
            body: typeof m.body === "string" ? m.body : "",
            messageType: normalizeMessageType(typeof m.message_type === "string" ? m.message_type : null),
            contextTag: normalizeContextTag(typeof m.context_tag === "string" ? m.context_tag : null),
            statusTag: normalizeStatusTag(typeof m.status_tag === "string" ? m.status_tag : null, "active"),
            metadata: parseContextMetadata(m.metadata),
            createdAt: typeof m.created_at === "string" ? m.created_at : "",
            status: "sent",
          }))
        );
        await supabase.from("thread_participants")
          .update({ last_read_at: new Date().toISOString() })
          .eq("thread_id", thread.id)
          .eq("user_id", userId)
          .then(() => null, () => null);
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cx:manual-unread-changed"));
        if (isStale()) return;
        await loadThreadReactions({
          kind: "group",
          threadScopeId: thread.id,
          viewerId: userId,
          threadToken: token,
        });
        return;
      }

      if (parsed.kind === "event") {
        setActiveCurrentGroup(null);
        const currentEventId = parsed.id;
        const threadRes = await supabase
          .from("threads")
          .select("id,thread_type,event_id")
          .eq("event_id", parsed.id)
          .maybeSingle();
        if (threadRes.error) throw new Error(threadRes.error.message);
        if (isStale()) return;
        const thread = (threadRes.data ?? null) as ThreadDbRow | null;
        if (!thread?.id || thread.thread_type !== "event") throw new Error("Event chat not found.");

        const memberRes = await supabase
          .from("thread_participants")
          .select("last_read_at,messaging_state,activated_at,activation_cycle_start,activation_cycle_end,archived_at")
          .eq("thread_id", thread.id)
          .eq("user_id", userId)
          .maybeSingle();
        if (memberRes.error || !memberRes.data) {
          throw new Error("You do not have access to this event chat.");
        }
        if (isStale()) return;
        const meParticipant = memberRes.data as ThreadParticipantDbRow;

        const [eventRes, messagesRes] = await Promise.all([
          supabase
            .from("events")
            .select("*")
            .eq("id", parsed.id)
            .maybeSingle(),
          supabase
            .from("thread_messages")
            .select("id,sender_id,body,message_type,context_tag,status_tag,metadata,created_at")
            .eq("thread_id", thread.id)
            .order("created_at", { ascending: true })
            .limit(1200),
        ]);
        if (messagesRes.error) throw new Error(messagesRes.error.message);
        if (isStale()) return;
        const mappedEvent = mapEventRows(eventRes.data ? [eventRes.data] : [])[0] ?? null;
        const eventRow = (eventRes.data ?? null) as Record<string, unknown> | null;
        const title = mappedEvent?.title || "Event";
        const eventAccessType = normalizeEventAccessType(
          typeof eventRow?.event_access_type === "string" ? eventRow.event_access_type : null,
          typeof eventRow?.visibility === "string" ? eventRow.visibility : null
        );
        const eventChatMode = normalizeEventChatMode(
          typeof eventRow?.chat_mode === "string" ? eventRow.chat_mode : null,
          eventAccessType
        );
        const isEventHost = typeof eventRow?.host_user_id === "string" && eventRow.host_user_id === userId;
        const eventComposerCanPost = canPostToEventThread({
          accessType: eventAccessType,
          chatMode: eventChatMode,
          isHost: isEventHost,
        });
        const location = [mappedEvent?.city ?? "", mappedEvent?.country ?? ""]
          .filter(Boolean)
          .join(", ");
        const date = mappedEvent?.startsAt ? formatDateShort(mappedEvent.startsAt) : "";
        if (!isStale()) {
          setActiveCurrentEvent(mappedEvent);
        }
        const contexts = await hydrateContextState(thread.id);
        if (isStale()) return;
        const primaryContext = contexts.find((ctx) => isLivePendingContext(ctx)) ?? contexts[0] ?? null;
        const hasAcceptedInteraction = contexts.some((ctx) => isChatUnlockingContext(ctx));
        setActiveLastReadAt(meParticipant.last_read_at ?? null);
        setActivePeerLastReadAt(null);

        setActiveMeta({
          kind: "event",
          contextTag: primaryContext?.contextTag ?? "event_chat",
          statusTag: primaryContext?.statusTag ?? "active",
          title,
          subtitle: [location, date].filter(Boolean).join(" • ") || "Event",
          avatarUrl: mappedEvent?.coverUrl && mappedEvent.coverStatus !== "rejected" ? mappedEvent.coverUrl : null,
          badge: eventThreadTabLabel(eventAccessType),
          otherUserId: null,
          connectionId: null,
          tripId: null,
          eventId: parsed.id,
          threadId: thread.id,
          messagingState: normalizeMessagingState(meParticipant?.messaging_state, meParticipant?.archived_at ? "archived" : "inactive"),
          activatedAt: meParticipant?.activated_at ?? null,
          activationCycleStart: meParticipant?.activation_cycle_start ?? null,
          activationCycleEnd: meParticipant?.activation_cycle_end ?? null,
          hasAcceptedInteraction,
          isRelationshipPending: isPendingLikeStatus(primaryContext?.statusTag ?? "active") && !hasAcceptedInteraction,
          serviceInquiryId: null,
          serviceInquiryRequesterId: null,
          serviceInquiryRecipientId: null,
          serviceInquiryFollowupUsed: false,
          eventAccessType,
          eventChatMode,
          canPostToEventThread: eventComposerCanPost,
          isEventHost,
        });
        setActiveMessages(
          ((messagesRes.data ?? []) as Array<Record<string, unknown>>).map((m) => ({
            id: typeof m.id === "string" ? m.id : crypto.randomUUID(),
            senderId: typeof m.sender_id === "string" ? m.sender_id : "",
            body: typeof m.body === "string" ? m.body : "",
            messageType: normalizeMessageType(typeof m.message_type === "string" ? m.message_type : null),
            contextTag: normalizeContextTag(typeof m.context_tag === "string" ? m.context_tag : null),
            statusTag: normalizeStatusTag(typeof m.status_tag === "string" ? m.status_tag : null, "active"),
            metadata: parseContextMetadata(m.metadata),
            createdAt: typeof m.created_at === "string" ? m.created_at : "",
            status: "sent",
          }))
        );
        await supabase.from("thread_participants")
          .update({ last_read_at: new Date().toISOString() })
          .eq("thread_id", thread.id)
          .eq("user_id", userId)
          .then(() => null, () => null);
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("cx:manual-unread-changed"));
        if (isStale()) return;
        await loadThreadReactions({
          kind: "event",
          threadScopeId: thread.id,
          viewerId: userId,
          threadToken: token,
        });
        return;
      }
    } catch (e: unknown) {
      if (isStale()) return;
      setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to load thread.");
      setActiveMeta(null);
      setActiveMessages([]);
      setActiveLastReadAt(null);
      setActivePeerLastReadAt(null);
    } finally {
      if (!isStale()) {
        setThreadLoading(false);
      }
    }
  }, [buildInboxUrl, loadThreadReactions, router]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setThreadsHydrated(false);
      setLoading(true);
      setError(null);
      setThreadPrefsInLocalMode(false);

      // Speed: the inbox used to wait for ~9 database round trips one after the other (about 4 s on a
      // phone). The session comes from the device, and independent reads now run together.
      const sessionRes = await supabase.auth.getSession();
      let user = sessionRes.data.session?.user ?? null;
      if (!user) {
        const { data: authData } = await supabase.auth.getUser();
        user = authData.user;
      }
      if (!user) {
        router.replace(signInHref());
        return;
      }
      const userId = user.id;
      perfMark("session");

      const tripRequestColumnsPrimary = "id,trip_id,requester_id,status,updated_at,created_at";
      const tripRequestColumnsFallback = "id,trip_id,requester_id,status,updated_at,created_at";
      const runThreadsQuery = () =>
        supabase
          .from("threads")
          .select("id,thread_type,connection_id,trip_id,event_id,group_id,direct_user_low,direct_user_high,last_message_at,created_at")
          .in("thread_type", ["connection", "trip", "direct", "event", "group"])
          .order("last_message_at", { ascending: false, nullsFirst: false })
          .limit(500);

      const [
        profileCheck,
        visibleRowsFirst,
        ownedTripsFirst,
        acceptedOutgoingFirst,
        eventMembershipsFirst,
        groupMembershipsFirst,
        hostedEventsFirst,
        hostedGroupsFirst,
        threadsFirst,
      ] = await Promise.all([
        supabase.from("profiles").select("user_id").eq("user_id", userId).maybeSingle(),
        fetchVisibleConnections(supabase, userId).catch(() => null),
        supabase.from("trips").select("id").eq("user_id", userId).limit(500),
        supabase.from("trip_requests").select(tripRequestColumnsPrimary).eq("requester_id", userId).eq("status", "accepted").limit(500),
        supabase.from("event_members").select("event_id,status").eq("user_id", userId).in("status", ["host", "going", "waitlist"]),
        supabase.from("group_members").select("group_id").eq("user_id", userId).limit(300),
        supabase.from("events").select("id").eq("host_user_id", userId).limit(300),
        supabase.from("groups").select("id").eq("host_user_id", userId).limit(300),
        runThreadsQuery(),
      ]);

      perfMark("round1");
      // Verify profile exists — stale session without a profile redirects to onboarding
      if (!profileCheck.error && !profileCheck.data) {
        router.replace("/onboarding/start");
        return;
      }

      if (cancelled) return;
      setMeId(user.id);

      // Load viewer's own teacher/service-inquiry toggles so we can show/hide those inbox filters.
      void (async () => {
        const [tpRes, inqRes] = await Promise.all([
          supabase.from("teacher_profiles").select("teacher_profile_enabled").eq("user_id", user.id).maybeSingle(),
          supabase.from("teacher_info_profiles").select("is_enabled").eq("user_id", user.id).maybeSingle(),
        ]);
        if (cancelled) return;
        const bookingOn = (tpRes.data as { teacher_profile_enabled?: boolean } | null)?.teacher_profile_enabled === true;
        // Service Inquiries requires teacher profile to be active first
        const serviceOn = bookingOn && (inqRes.data as { is_enabled?: boolean } | null)?.is_enabled === true;
        setViewerBookingEnabled(bookingOn);
        setViewerServiceEnabled(serviceOn);
        // Auto-redirect to booking or service filter only when no explicit kind was requested
        if (!searchParams.get("kind")) {
          if (bookingOn) setKindFilter("booking");
          else if (serviceOn) setKindFilter("service");
        }
      })();

      const authAvatar =
        typeof user.user_metadata?.avatar_url === "string"
          ? user.user_metadata.avatar_url
          : typeof user.user_metadata?.picture === "string"
          ? user.user_metadata.picture
          : null;
      setMeAvatarUrl(authAvatar);

      if (!authAvatar) {
        void supabase
          .from("profiles")
          .select("avatar_url")
          .eq("user_id", userId)
          .maybeSingle()
          .then((meProfileRes) => {
            if (!cancelled && !meProfileRes.error) {
              const meProfile = meProfileRes.data as { avatar_url?: string | null } | null;
              setMeAvatarUrl(meProfile?.avatar_url ?? null);
            }
          });
      }

      try {
        let archivedFromDb: Record<string, true> = {};
        let mutedFromDb: Record<string, string> = {};
        let pinnedFromDb: Record<string, true> = {};
        let localContextsByThreadId: Record<string, ThreadContextItem[]> = {};
        const visibleRows = visibleRowsFirst ?? (await fetchVisibleConnections(supabase, userId));
        const allConnections = visibleRows;
        const visibleConnections = visibleRows.filter((row) => row.is_visible_in_messages);
        const otherUserIds = Array.from(new Set(allConnections.map((row) => row.other_user_id).filter(Boolean)));
        const tripIds = Array.from(new Set(visibleConnections.map((row) => row.trip_id).filter(Boolean))) as string[];
        const connectionsById: Record<string, (typeof allConnections)[number]> = Object.fromEntries(
          allConnections.map((row) => [row.id, row])
        );

        const ownedTripsRes = ownedTripsFirst;
        const acceptedOutgoingPrimaryRes = acceptedOutgoingFirst;

        let acceptedOutgoingRows = (acceptedOutgoingPrimaryRes.data ?? []) as TripRequestRow[];
        if (acceptedOutgoingPrimaryRes.error) {
          const msg = acceptedOutgoingPrimaryRes.error.message.toLowerCase();
          if (msg.includes("column") || msg.includes("schema cache")) {
            const acceptedOutgoingFallbackRes = await supabase
              .from("trip_requests")
              .select(tripRequestColumnsFallback)
              .eq("requester_id", user.id)
              .eq("status", "accepted")
              .limit(500);
            acceptedOutgoingRows = (acceptedOutgoingFallbackRes.data ?? []) as TripRequestRow[];
          }
        }

        const ownedTripIds = Array.from(
          new Set(
            ((ownedTripsRes.data ?? []) as Array<Record<string, unknown>>)
              .map((row) => (typeof row.id === "string" ? row.id : ""))
              .filter(Boolean)
          )
        );

        let acceptedIncomingRes: { data: unknown[]; error: { message: string } | null } = { data: [], error: null };
        if (ownedTripIds.length) {
          const incomingPrimary = await supabase
            .from("trip_requests")
            .select(tripRequestColumnsPrimary)
            .in("trip_id", ownedTripIds)
            .eq("status", "accepted")
            .limit(1000);
          if (incomingPrimary.error) {
            const msg = incomingPrimary.error.message.toLowerCase();
            if (msg.includes("column") || msg.includes("schema cache")) {
              const incomingFallback = await supabase
                .from("trip_requests")
                .select(tripRequestColumnsFallback)
                .in("trip_id", ownedTripIds)
                .eq("status", "accepted")
                .limit(1000);
              acceptedIncomingRes = {
                data: (incomingFallback.data ?? []) as unknown[],
                error: incomingFallback.error ? { message: incomingFallback.error.message } : null,
              };
            } else {
              acceptedIncomingRes = { data: [], error: { message: incomingPrimary.error.message } };
            }
          } else {
            acceptedIncomingRes = { data: (incomingPrimary.data ?? []) as unknown[], error: null };
          }
        }

        const acceptedTripRows = [
          ...acceptedOutgoingRows,
          ...((acceptedIncomingRes.data ?? []) as TripRequestRow[]),
        ].filter((row) => (row.trip_id ?? "").length > 0);

        const acceptedTripIds = Array.from(new Set(acceptedTripRows.map((row) => row.trip_id ?? "").filter(Boolean)));
        const acceptedTripUpdatedAtById: Record<string, string> = {};
        acceptedTripRows.forEach((row) => {
          const id = row.trip_id ?? "";
          if (!id) return;
          const candidate = row.decided_at || row.updated_at || row.created_at || new Date().toISOString();
          const prev = acceptedTripUpdatedAtById[id];
          if (!prev || toTime(candidate) > toTime(prev)) acceptedTripUpdatedAtById[id] = candidate;
        });

        const eventMembershipsRes = eventMembershipsFirst;
        const groupMembershipsRes = groupMembershipsFirst;
        const hostedEventsRes = hostedEventsFirst;
        const hostedGroupsRes = hostedGroupsFirst;

        const joinedEventIds = Array.from(
          new Set(
            [
              ...((eventMembershipsRes.data ?? []) as Array<Record<string, unknown>>).map((row) =>
                typeof row.event_id === "string" ? row.event_id : ""
              ),
              ...((hostedEventsRes.data ?? []) as Array<Record<string, unknown>>).map((row) =>
                typeof row.id === "string" ? row.id : ""
              ),
            ]
              .filter(Boolean)
          )
        );
        const joinedGroupIds = Array.from(
          new Set(
            [
              ...((groupMembershipsRes.data ?? []) as Array<Record<string, unknown>>).map((row) =>
                typeof row.group_id === "string" ? row.group_id : ""
              ),
              ...((hostedGroupsRes.data ?? []) as Array<Record<string, unknown>>).map((row) =>
                typeof row.id === "string" ? row.id : ""
              ),
            ]
              .filter(Boolean)
          )
        );

        setThreadQuotaSummary((prev) => ({
          eventCreated: prev?.eventCreated ?? 0,
          eventLimit: prev?.eventLimit ?? null,
          groupCreated: prev?.groupCreated ?? 0,
          groupLimit: prev?.groupLimit ?? null,
          eventJoined: joinedEventIds.length,
          groupJoined: joinedGroupIds.length,
        }));

        const firstThreadRows = (threadsFirst.error ? [] : threadsFirst.data ?? []) as Array<{ event_id?: string | null; group_id?: string | null }>;
        const eventIdsWithThread = new Set(firstThreadRows.map((row) => row.event_id ?? "").filter(Boolean));
        const groupIdsWithThread = new Set(firstThreadRows.map((row) => row.group_id ?? "").filter(Boolean));
        const missingEventThreadIds = threadsFirst.error ? joinedEventIds : joinedEventIds.filter((id) => !eventIdsWithThread.has(id));
        const missingGroupThreadIds = threadsFirst.error ? joinedGroupIds : joinedGroupIds.filter((id) => !groupIdsWithThread.has(id));

        // Older events/groups may have no chat yet: create them, but in the background, at most once a
        // week per event (some can't get a chat, e.g. past or hidden events, and were retried on every
        // visit, adding about a second). Joining an event creates its chat right away anyway.
        const ensuredKey = `cx_inbox_ensured_v1:${user.id}`;
        const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        let ensuredAt: Record<string, number> = {};
        try {
          ensuredAt = JSON.parse(localStorage.getItem(ensuredKey) ?? "{}") as Record<string, number>;
        } catch {
          ensuredAt = {};
        }
        const notTriedRecently = (id: string) => !(Number(ensuredAt[id]) > weekAgo);
        const eventsToEnsure = missingEventThreadIds.filter(notTriedRecently).slice(0, 50);
        const groupsToEnsure = missingGroupThreadIds.filter(notTriedRecently).slice(0, 50);
        const ensureMissingThreads = () =>
          Promise.all([
            ...eventsToEnsure.map((eventId) =>
              supabase
                .rpc("cx_ensure_event_thread", { p_event_id: eventId, p_actor: user.id, p_requester: user.id })
                .then(() => null, () => null)
            ),
            ...groupsToEnsure.map((groupId) =>
              supabase
                .rpc("cx_ensure_group_thread", { p_group_id: groupId, p_actor: user.id })
                .then(() => null, () => null)
            ),
          ]).then(() => {
            try {
              const now = Date.now();
              const next: Record<string, number> = {};
              Object.entries(ensuredAt).forEach(([id, at]) => {
                if (Number(at) > weekAgo) next[id] = Number(at);
              });
              [...eventsToEnsure, ...groupsToEnsure].forEach((id) => {
                next[id] = now;
              });
              localStorage.setItem(ensuredKey, JSON.stringify(next));
            } catch {
              /* storage blocked: try again next time */
            }
          });

        let threadsRes = threadsFirst;
        if (threadsFirst.error) {
          // No thread list at all: create what's missing first, then read again (old behaviour).
          await ensureMissingThreads();
          threadsRes = await runThreadsQuery();
        } else if (eventsToEnsure.length || groupsToEnsure.length) {
          void ensureMissingThreads();
        }

        const threadsRelationMissing =
          Boolean(threadsRes.error) &&
          (threadsRes.error?.message.toLowerCase().includes("relation") ||
            threadsRes.error?.message.toLowerCase().includes("does not exist") ||
            threadsRes.error?.message.toLowerCase().includes("schema cache") ||
            threadsRes.error?.message.toLowerCase().includes("could not find the table"));

        let mergedThreads: ThreadRow[] = [];

        if (!threadsRes.error && Array.isArray(threadsRes.data) && threadsRes.data.length > 0) {
          const threadRows = (threadsRes.data ?? []) as ThreadDbRow[];
          const threadIds = threadRows.map((row) => row.id ?? "").filter(Boolean);
          const directThreadDbIds = threadRows.filter((row) => row.thread_type === "direct").map((row) => row.id ?? "").filter(Boolean);
          const connectionThreadIds = Array.from(
            new Set(threadRows.filter((row) => row.thread_type === "connection").map((row) => row.connection_id ?? "").filter(Boolean))
          );
          const tripThreadIds = Array.from(
            new Set(threadRows.filter((row) => row.thread_type === "trip").map((row) => row.trip_id ?? "").filter(Boolean))
          );
          const eventThreadIds = Array.from(
            new Set(threadRows.filter((row) => row.thread_type === "event").map((row) => row.event_id ?? "").filter(Boolean))
          );
          const groupThreadIds = Array.from(
            new Set(threadRows.filter((row) => row.thread_type === "group").map((row) => row.group_id ?? "").filter(Boolean))
          );
          const directCounterpartIds = Array.from(
            new Set(
              threadRows
                .filter((row) => row.thread_type === "direct")
                .flatMap((row) => [row.direct_user_low ?? "", row.direct_user_high ?? ""])
                .filter((id) => id && id !== user.id)
            )
          );
          const threadOtherUserIds = Array.from(
            new Set(
              [...otherUserIds, ...connectionThreadIds, ...directCounterpartIds]
                .map((connectionId) => connectionsById[connectionId]?.other_user_id ?? "")
                .concat(directCounterpartIds)
                .filter((value): value is string => Boolean(value))
            )
          );
          const allTripIds = Array.from(new Set([...tripIds, ...tripThreadIds, ...acceptedTripIds]));

          perfMark("round2");
          const [profilesRes, tripsRes, eventsRes, groupsRes, threadMessagesRes, threadParticipantsRes, threadContextsRes, threadParticipantsAllRes] = await Promise.all([
            threadOtherUserIds.length
              ? supabase
                  .from("profiles")
                  .select("user_id,display_name,avatar_url,city,country")
                  .in("user_id", threadOtherUserIds)
              : Promise.resolve({ data: [], error: null }),
            allTripIds.length
              ? supabase
                  .from("trips")
                  .select("id,destination_city,destination_country,start_date,end_date")
                  .in("id", allTripIds)
              : Promise.resolve({ data: [], error: null }),
            Array.from(new Set([...eventThreadIds, ...joinedEventIds])).length
              ? supabase
                  .from("events")
                  // Speed: only the fields the inbox shows (not every column of up to 300 events).
                  .select("id,host_user_id,title,description,event_type,city,country,starts_at,ends_at,created_at,updated_at,cover_url,cover_status,status")
                  .in("id", Array.from(new Set([...eventThreadIds, ...joinedEventIds])).slice(0, 300))
              : Promise.resolve({ data: [], error: null }),
            Array.from(new Set([...groupThreadIds, ...joinedGroupIds])).length
              ? supabase
                  .from("groups")
                  .select("id,host_user_id,title,description,chat_mode,city,country,cover_url,cover_status,max_members,invite_token,status,created_at,updated_at")
                  .in("id", Array.from(new Set([...groupThreadIds, ...joinedGroupIds])).slice(0, 300))
              : Promise.resolve({ data: [], error: null }),
            threadIds.length
              ? supabase
                  .from("thread_messages")
                  .select("id,thread_id,sender_id,body,created_at,message_type")
                  .in("thread_id", threadIds)
                  .order("created_at", { ascending: false })
                  .limit(1000)
              : Promise.resolve({ data: [], error: null }),
            threadIds.length
              ? supabase
                  .from("thread_participants")
                  .select("thread_id,last_read_at,archived_at,muted_until,pinned_at,messaging_state,activated_at,activation_cycle_start,activation_cycle_end")
                  .eq("user_id", user.id)
                  .in("thread_id", threadIds)
              : Promise.resolve({ data: [], error: null }),
            threadIds.length
              ? supabase
                  .from("thread_contexts")
                  .select("id,thread_id,source_table,source_id,context_tag,status_tag,title,city,start_date,end_date,requester_id,recipient_id,metadata,created_at,updated_at")
                  .in("thread_id", threadIds)
                  .order("updated_at", { ascending: false })
                  .limit(1500)
              : Promise.resolve({ data: [], error: null }),
            // Speed: everyone in a thread is only needed to find the other person of a direct chat
            // (event chats can have hundreds of members).
            directThreadDbIds.length
              ? supabase
                  .from("thread_participants")
                  .select("thread_id,user_id")
                  .in("thread_id", directThreadDbIds)
              : Promise.resolve({ data: [], error: null }),
          ]);

          perfMark("round3");
          const profilesById: Record<string, { displayName: string; avatarUrl: string | null; city: string; country: string }> = {};
          ((profilesRes.data ?? []) as ProfileRow[]).forEach((row) => {
            const key = row.user_id ?? "";
            if (!key) return;
            profilesById[key] = {
              displayName: row.display_name ?? "Unknown",
              avatarUrl: row.avatar_url ?? null,
              city: row.city ?? "",
              country: row.country ?? "",
            };
          });
          setComposeConnectionTargets(
            buildComposeTargets(
              visibleConnections.map((row) => ({
                id: row.id,
                other_user_id: row.other_user_id,
                trip_id: row.trip_id ?? null,
                connect_context: row.connect_context ?? null,
              })),
              profilesById
            )
          );

          const tripsById: Record<string, TripRow> = {};
          ((tripsRes.data ?? []) as TripRow[]).forEach((row) => {
            const key = row.id ?? "";
            if (!key) return;
            tripsById[key] = row;
          });
          const eventsById: Record<
            string,
            { title: string; city: string; country: string; startsAt: string | null; coverUrl: string | null; eventType: string; description: string | null; hostUserId: string | null }
          > = {};
          mapEventRows((eventsRes.data ?? []) as unknown[]).forEach((row) => {
            eventsById[row.id] = {
              title: row.title,
              city: row.city ?? "",
              country: row.country ?? "",
              startsAt: row.startsAt,
              coverUrl: (row.coverUrl && row.coverStatus !== "rejected") ? row.coverUrl : null,
              eventType: row.eventType,
              description: row.description ?? null,
              hostUserId: row.hostUserId ?? null,
            };
          });
          const hostedEventIdSet = new Set(
            ((hostedEventsRes.data ?? []) as Array<Record<string, unknown>>).map((r) =>
              typeof r.id === "string" ? r.id : ""
            ).filter(Boolean)
          );
          const hostedGroupIdSet = new Set(
            ((hostedGroupsRes.data ?? []) as Array<Record<string, unknown>>).map((r) =>
              typeof r.id === "string" ? r.id : ""
            ).filter(Boolean)
          );
          const groupsById: Record<string, ActiveGroupThreadRecord> = {};
          mapGroupRows((groupsRes.data ?? []) as unknown[]).forEach((row) => {
            groupsById[row.id] = {
              ...row,
              isHost: row.hostUserId === user.id || hostedGroupIdSet.has(row.id),
            };
          });
          setComposeTripTargets(buildTripComposeTargets(acceptedTripIds, tripsById, acceptedTripUpdatedAtById));

          const lastByThread: Record<string, { body: string; senderId: string; createdAt: string }> = {};
          const threadMessagesByThread: Record<string, Array<{ senderId: string; createdAt: string }>> = {};
          ((threadMessagesRes.data ?? []) as ThreadMessageDbRow[]).forEach((row) => {
            const key = row.thread_id ?? "";
            if (!key) return;
            const messageType = normalizeMessageType(typeof row.message_type === "string" ? row.message_type : null);
            if (messageType !== "text") return;
            if (!lastByThread[key]) {
              const parsedBody = parseReplyPayload(row.body ?? "");
              lastByThread[key] = {
                body: parsedBody.text,
                senderId: row.sender_id ?? "",
                createdAt: row.created_at ?? "",
              };
            }
            if (!threadMessagesByThread[key]) threadMessagesByThread[key] = [];
            threadMessagesByThread[key].push({
              senderId: row.sender_id ?? "",
              createdAt: row.created_at ?? "",
            });
          });

          const lastReadByThread: Record<string, string> = {};
          const messagingStateByThread: Record<
            string,
            { messagingState: MessagingState; activatedAt: string | null; activationCycleStart: string | null; activationCycleEnd: string | null }
          > = {};
          const participantUserIdsByThread: Record<string, string[]> = {};
          const archivedByToken: Record<string, true> = {};
          const mutedUntilByToken: Record<string, string> = {};
          const pinnedByToken: Record<string, true> = {};
          const tokenByDbThreadId: Record<string, string> = {};
          threadRows.forEach((row) => {
            const dbThreadId = row.id ?? "";
            if (!dbThreadId) return;
            if (row.thread_type === "connection" && row.connection_id) {
              tokenByDbThreadId[dbThreadId] = `conn:${row.connection_id}`;
              return;
            }
            if (row.thread_type === "trip" && row.trip_id) {
              tokenByDbThreadId[dbThreadId] = `trip:${row.trip_id}`;
              return;
            }
            if (row.thread_type === "direct") {
              tokenByDbThreadId[dbThreadId] = `direct:${dbThreadId}`;
              return;
            }
            if (row.thread_type === "event" && row.event_id) {
              tokenByDbThreadId[dbThreadId] = `event:${row.event_id}`;
              return;
            }
            if (row.thread_type === "group" && row.group_id) {
              tokenByDbThreadId[dbThreadId] = `group:${row.group_id}`;
            }
          });

          ((threadParticipantsAllRes.data ?? []) as Array<Record<string, unknown>>).forEach((row) => {
            const threadId = typeof row.thread_id === "string" ? row.thread_id : "";
            const participantId = typeof row.user_id === "string" ? row.user_id : "";
            if (!threadId || !participantId) return;
            if (!participantUserIdsByThread[threadId]) participantUserIdsByThread[threadId] = [];
            participantUserIdsByThread[threadId].push(participantId);
          });

          ((threadParticipantsRes.data ?? []) as ThreadParticipantDbRow[]).forEach((row) => {
            const threadId = row.thread_id ?? "";
            const lastReadAt = row.last_read_at ?? "";
            if (threadId) lastReadByThread[threadId] = lastReadAt;

            if (threadId) {
              messagingStateByThread[threadId] = {
                messagingState: normalizeMessagingState(row.messaging_state, row.archived_at ? "archived" : "inactive"),
                activatedAt: row.activated_at ?? null,
                activationCycleStart: row.activation_cycle_start ?? null,
                activationCycleEnd: row.activation_cycle_end ?? null,
              };
            }

            const token = tokenByDbThreadId[threadId] ?? "";
            if (!token) return;
            const archivedAt = row.archived_at ?? "";
            const mutedUntil = row.muted_until ?? "";
            const pinnedAt = row.pinned_at ?? "";
            if (archivedAt) archivedByToken[token] = true;
            if (mutedUntil && toTime(mutedUntil) > Date.now()) mutedUntilByToken[token] = mutedUntil;
            if (pinnedAt) pinnedByToken[token] = true;
          });

          archivedFromDb = archivedByToken;
          mutedFromDb = mutedUntilByToken;
          pinnedFromDb = pinnedByToken;

          const contextsByThread: Record<string, ThreadContextItem[]> = {};
          if (!threadContextsRes.error) {
            ((threadContextsRes.data ?? []) as ThreadContextRow[]).forEach((row) => {
              const normalized = normalizeThreadContextRow(row);
              if (!normalized) return;
              if (!contextsByThread[normalized.threadId]) contextsByThread[normalized.threadId] = [];
              contextsByThread[normalized.threadId].push(normalized);
            });
          }
          localContextsByThreadId = contextsByThread;

          const unreadCountByThread: Record<string, number> = {};
          Object.entries(threadMessagesByThread).forEach(([threadId, rows]) => {
            const lastReadAt = lastReadByThread[threadId];
            const lastReadTime = lastReadAt ? Date.parse(lastReadAt) : 0;
            const count = rows.filter((row) => {
              if (!row.createdAt) return false;
              if (row.senderId === user.id) return false;
              const createdAtTime = Date.parse(row.createdAt);
              if (!Number.isFinite(createdAtTime)) return false;
              return createdAtTime > lastReadTime;
            }).length;
            unreadCountByThread[threadId] = count;
          });

          const mappedFromThreadsUnfiltered: Array<ThreadRow | null> = threadRows
            .map((row) => {
              const threadId = row.id ?? "";
              if (!threadId) return null;
              const last = lastByThread[threadId];
              const updatedAt = last?.createdAt || row.last_message_at || row.created_at || new Date().toISOString();

              if (row.thread_type === "connection") {
                const connectionId = row.connection_id ?? "";
                const connection = connectionsById[connectionId];
                if (!connection) return null;
                const other = profilesById[connection.other_user_id];
                const participantState = messagingStateByThread[threadId];
                const connContexts = contextsByThread[threadId] ?? [];
                const connHasAccepted = connContexts.some(
                  (ctx) => isChatUnlockingContext(ctx)
                ) || connection.status === "accepted";
                const connPrimary = connContexts.find((ctx) => isLivePendingContext(ctx)) ?? connContexts[0] ?? null;
                return {
                  threadId: `conn:${connection.id}`,
                  dbThreadId: threadId,
                  kind: "connection",
                  title: other?.displayName ?? "Connection",
                  subtitle: [other?.city ?? "", other?.country ?? ""].filter(Boolean).join(", ") || "Connection",
                  avatarUrl: other?.avatarUrl ?? null,
                  preview: last?.body || "No messages yet.",
                  updatedAt,
                  unreadCount: unreadCountByThread[threadId] ?? (last && last.senderId !== user.id ? 1 : 0),
                  badge: "Connection",
                  otherUserId: connection.other_user_id,
                  eventId: null,
                  groupId: null,
                  connectionId: connection.id,
                  contextTag: connPrimary?.contextTag ?? "connection_request",
                  statusTag: connection.status === "accepted" ? "accepted" : (connPrimary?.statusTag ?? "pending"),
                  hasPendingRequest: connContexts.some((ctx) => isLivePendingContext(ctx)),
                  hasAcceptedInteraction: connHasAccepted,
                  messagingState: participantState?.messagingState ?? "inactive",
                  activatedAt: participantState?.activatedAt ?? null,
                  activationCycleStart: participantState?.activationCycleStart ?? null,
                  activationCycleEnd: participantState?.activationCycleEnd ?? null,
                } satisfies ThreadRow;
              }

              if (row.thread_type === "trip") {
                const id = row.trip_id ?? "";
                if (!id) return null;
                const trip = tripsById[id];
                const participantState = messagingStateByThread[threadId];
                return {
                  threadId: `trip:${id}`,
                  dbThreadId: threadId,
                  kind: "trip",
                  title: trip?.destination_city ? `Trip to ${trip.destination_city}` : "Trip chat",
                  subtitle: parseTripLabel(trip ?? null),
                  avatarUrl: null,
                  preview: last?.body || "Trip thread",
                  updatedAt,
                  unreadCount: unreadCountByThread[threadId] ?? (last && last.senderId !== user.id ? 1 : 0),
                  badge: "Trip",
                  otherUserId: null,
                  eventId: null,
                  groupId: null,
                  messagingState: participantState?.messagingState ?? "inactive",
                  activatedAt: participantState?.activatedAt ?? null,
                  activationCycleStart: participantState?.activationCycleStart ?? null,
                  activationCycleEnd: participantState?.activationCycleEnd ?? null,
                } satisfies ThreadRow;
              }
              if (row.thread_type === "direct") {
                const participantIds = (participantUserIdsByThread[threadId] ?? []).filter((id) => id !== user.id);
                // Fallback: threads created via creator_id/recipient_id may not have thread_participants entries.
                // Derive other user from activity/context requester_id or recipient_id.
                const threadCtxs = contextsByThread[threadId] ?? [];
                const fallbackOtherId = threadCtxs.map((c) =>
                  c.requesterId === user.id ? c.recipientId : c.requesterId
                ).find((id) => id && id !== user.id) ?? "";
                const otherUserId = participantIds[0] ?? fallbackOtherId;
                const other = profilesById[otherUserId];
                const participantState = messagingStateByThread[threadId];
                const directContexts = contextsByThread[threadId] ?? [];
                const directSorted = [...directContexts].sort((a, b) => {
                  const aScore = isLivePendingContext(a) ? 100 : 0;
                  const bScore = isLivePendingContext(b) ? 100 : 0;
                  if (aScore !== bScore) return bScore - aScore;
                  return (b.updatedAt || b.createdAt || "").localeCompare(a.updatedAt || a.createdAt || "");
                });
                const directPrimary = directSorted[0] ?? null;
                const directHasAccepted = directSorted.some(
                  (ctx) => isChatUnlockingContext(ctx)
                );
                return {
                  threadId: `direct:${threadId}`,
                  dbThreadId: threadId,
                  kind: "direct",
                  title: other?.displayName ?? "Direct chat",
                  subtitle: [other?.city ?? "", other?.country ?? ""].filter(Boolean).join(", ") || "Member chat",
                  avatarUrl: other?.avatarUrl ?? null,
                  preview: last?.body || "",
                  updatedAt,
                  unreadCount: unreadCountByThread[threadId] ?? (last && last.senderId !== user.id ? 1 : 0),
                  badge: "Chat",
                  otherUserId,
                  eventId: null,
                  groupId: null,
                  contextTag: directPrimary?.contextTag ?? "regular_chat",
                  statusTag: directPrimary?.statusTag ?? "active",
                  hasPendingRequest: directSorted.some((ctx) => isLivePendingContext(ctx)),
                  hasAcceptedInteraction: directHasAccepted,
                  messagingState: participantState?.messagingState ?? "inactive",
                  activatedAt: participantState?.activatedAt ?? null,
                  activationCycleStart: participantState?.activationCycleStart ?? null,
                  activationCycleEnd: participantState?.activationCycleEnd ?? null,
                } satisfies ThreadRow;
              }
              if (row.thread_type === "event") {
                const eventId = row.event_id ?? "";
                const event = eventsById[eventId];
                const location = [event?.city ?? "", event?.country ?? ""].filter(Boolean).join(", ");
                const date = event?.startsAt ? formatDateShort(event.startsAt) : "";
                const participantState = messagingStateByThread[threadId];
                return {
                  threadId: `event:${eventId}`,
                  dbThreadId: threadId,
                  kind: "event",
                  title: event?.title || "Event",
                  subtitle: [location, date].filter(Boolean).join(" • ") || "Event",
                  avatarUrl: event?.coverUrl ?? null,
                  preview: last?.body || [event?.eventType ?? "", location, date].filter(Boolean).join(" • ") || "No messages yet.",
                  updatedAt,
                  unreadCount: unreadCountByThread[threadId] ?? (last && last.senderId !== user.id ? 1 : 0),
                  badge: "Event",
                  otherUserId: null,
                  eventId,
                  groupId: null,
                  isHost: event?.hostUserId === user.id || hostedEventIdSet.has(eventId),
                  messagingState: participantState?.messagingState ?? "inactive",
                  activatedAt: participantState?.activatedAt ?? null,
                  activationCycleStart: participantState?.activationCycleStart ?? null,
                  activationCycleEnd: participantState?.activationCycleEnd ?? null,
                } satisfies ThreadRow;
              }
              if (row.thread_type === "group") {
                const groupId = row.group_id ?? "";
                const group = groupsById[groupId];
                const location = [group?.city ?? "", group?.country ?? ""].filter(Boolean).join(", ");
                const participantState = messagingStateByThread[threadId];
                return {
                  threadId: `group:${groupId}`,
                  dbThreadId: threadId,
                  kind: "group",
                  title: group?.title || "Group",
                  subtitle: location || "Private Group",
                  avatarUrl: group?.coverUrl ?? null,
                  preview: last?.body || group?.description || location || "No messages yet.",
                  updatedAt,
                  unreadCount: unreadCountByThread[threadId] ?? (last && last.senderId !== user.id ? 1 : 0),
                  badge: "Group",
                  otherUserId: null,
                  eventId: null,
                  groupId,
                  isHost: group?.isHost === true || hostedGroupIdSet.has(groupId),
                  messagingState: participantState?.messagingState ?? "inactive",
                  activatedAt: participantState?.activatedAt ?? null,
                  activationCycleStart: participantState?.activationCycleStart ?? null,
                  activationCycleEnd: participantState?.activationCycleEnd ?? null,
                } satisfies ThreadRow;
              }
              return null;
            });

          const mappedFromThreads: ThreadRow[] = mappedFromThreadsUnfiltered
            .filter((row): row is ThreadRow => row !== null)
            .map((row) => enrichThreadWithContext(row, contextsByThread[row.dbThreadId ?? ""] ?? []))
            .filter(shouldIncludeInboxThread)
            .sort((a, b) => toTime(b.updatedAt) - toTime(a.updatedAt));

          const existingEventIds = new Set(
            mappedFromThreads.map((thread) => thread.eventId ?? "").filter(Boolean)
          );
          const existingGroupIds = new Set(
            mappedFromThreads.map((thread) => thread.groupId ?? "").filter(Boolean)
          );

          const syntheticEventThreads: ThreadRow[] = joinedEventIds
            .filter((eventId) => !existingEventIds.has(eventId))
            .map((eventId) => {
              const event = eventsById[eventId];
              const location = [event?.city ?? "", event?.country ?? ""].filter(Boolean).join(", ");
              const date = event?.startsAt ? formatDateShort(event.startsAt) : "";
              return {
                threadId: `event:${eventId}`,
                dbThreadId: null,
                kind: "event",
                title: event?.title || "Event",
                subtitle: [location, date].filter(Boolean).join(" • ") || "Event",
                avatarUrl: event?.coverUrl ?? null,
                preview: [event?.eventType ?? "", location, date].filter(Boolean).join(" • ") || "No messages yet.",
                updatedAt: event?.startsAt || new Date().toISOString(),
                unreadCount: 0,
                badge: "Event",
                otherUserId: null,
                eventId,
                groupId: null,
                isHost: event?.hostUserId === user.id || hostedEventIdSet.has(eventId),
                messagingState: "active",
                activatedAt: null,
                activationCycleStart: null,
                activationCycleEnd: null,
              } satisfies ThreadRow;
            });

          const syntheticGroupThreads: ThreadRow[] = joinedGroupIds
            .filter((groupId) => !existingGroupIds.has(groupId))
            .map((groupId) => {
              const group = groupsById[groupId];
              const location = [group?.city ?? "", group?.country ?? ""].filter(Boolean).join(", ");
              return {
                threadId: `group:${groupId}`,
                dbThreadId: null,
                kind: "group",
                title: group?.title || "Group",
                subtitle: location || "Private Group",
                avatarUrl: group?.coverUrl ?? null,
                preview: group?.description || location || "No messages yet.",
                updatedAt: group?.updatedAt || group?.createdAt || new Date().toISOString(),
                unreadCount: 0,
                badge: "Group",
                otherUserId: null,
                eventId: null,
                groupId,
                isHost: group?.isHost === true || hostedGroupIdSet.has(groupId),
                messagingState: "active",
                activatedAt: null,
                activationCycleStart: null,
                activationCycleEnd: null,
              } satisfies ThreadRow;
            });

          mergedThreads = collapseDuplicateInboxThreads(
            collapseDuplicateDirectConnectionThreads(
              [...mappedFromThreads, ...syntheticEventThreads, ...syntheticGroupThreads]
                .map((thread) => enrichThreadWithContext(thread, thread.dbThreadId ? localContextsByThreadId[thread.dbThreadId] ?? [] : []))
                .filter(shouldIncludeInboxThread)
            ).sort((a, b) => toTime(b.updatedAt) - toTime(a.updatedAt))
          );
        } else if (threadsRes.error && !threadsRelationMissing) {
          throw new Error(threadsRes.error.message);
        }

        if (mergedThreads.length === 0) {
          const fallbackConnectionRows = allConnections.filter(
            (row) => row.is_visible_in_messages || row.is_incoming_pending || row.is_outgoing_pending
          );

          if (fallbackConnectionRows.length > 0 || acceptedTripIds.length > 0) {
            const fallbackOtherUserIds = Array.from(
              new Set(fallbackConnectionRows.map((row) => row.other_user_id).filter(Boolean))
            );
            const fallbackTripIds = Array.from(
              new Set([...acceptedTripIds, ...fallbackConnectionRows.map((row) => row.trip_id ?? "").filter(Boolean)])
            );
            const fallbackConnectionIds = fallbackConnectionRows.map((row) => row.id).filter(Boolean);

            const [fallbackProfilesRes, fallbackTripsRes, fallbackMessagesRes] = await Promise.all([
              fallbackOtherUserIds.length
                ? supabase
                    .from("profiles")
                    .select("user_id,display_name,avatar_url,city,country")
                    .in("user_id", fallbackOtherUserIds)
                : Promise.resolve({ data: [], error: null }),
              fallbackTripIds.length
                ? supabase
                    .from("trips")
                    .select("id,destination_city,destination_country,start_date,end_date")
                    .in("id", fallbackTripIds)
                : Promise.resolve({ data: [], error: null }),
              fallbackConnectionIds.length
                ? supabase
                    .from("messages")
                    .select("connection_id,sender_id,body,created_at")
                    .in("connection_id", fallbackConnectionIds)
                    .order("created_at", { ascending: false })
                    .limit(2000)
                : Promise.resolve({ data: [], error: null }),
            ]);

            const fallbackProfilesById: Record<
              string,
              { displayName: string; avatarUrl: string | null; city: string; country: string }
            > = {};
            ((fallbackProfilesRes.data ?? []) as ProfileRow[]).forEach((row) => {
              const key = row.user_id ?? "";
              if (!key) return;
              fallbackProfilesById[key] = {
                displayName: row.display_name ?? "Connection",
                avatarUrl: row.avatar_url ?? null,
                city: row.city ?? "",
                country: row.country ?? "",
              };
            });

            const fallbackTripsById: Record<string, TripRow> = {};
            ((fallbackTripsRes.data ?? []) as TripRow[]).forEach((row) => {
              const key = row.id ?? "";
              if (!key) return;
              fallbackTripsById[key] = row;
            });

            const latestMessageByConnection: Record<string, { body: string; senderId: string; createdAt: string }> = {};
            ((fallbackMessagesRes.data ?? []) as Array<Record<string, unknown>>).forEach((row) => {
              const connectionId = typeof row.connection_id === "string" ? row.connection_id : "";
              if (!connectionId || latestMessageByConnection[connectionId]) return;
              latestMessageByConnection[connectionId] = {
                body: typeof row.body === "string" ? row.body : "",
                senderId: typeof row.sender_id === "string" ? row.sender_id : "",
                createdAt: typeof row.created_at === "string" ? row.created_at : "",
              };
            });

            const mapConnectionStatus = (value: string): ThreadStatusTag => {
              const normalized = value.trim().toLowerCase();
              if (normalized === "pending") return "pending";
              if (normalized === "accepted") return "accepted";
              if (normalized === "declined") return "declined";
              if (normalized === "cancelled") return "cancelled";
              return "active";
            };

            const fallbackConnections: ThreadRow[] = fallbackConnectionRows.map((row) => {
              const profile = fallbackProfilesById[row.other_user_id];
              const latest = latestMessageByConnection[row.id];
              const statusTag = mapConnectionStatus(row.status ?? "");
              const contextTag: ThreadContextTag = statusTag === "active" ? "regular_chat" : "connection_request";
              return {
                threadId: `conn:${row.id}`,
                dbThreadId: null,
                kind: "connection",
                contextTag,
                statusTag,
                hasPendingRequest: statusTag === "pending",
                title: profile?.displayName ?? "Connection",
                metaLabel: "",
                subtitle: [profile?.city ?? "", profile?.country ?? ""].filter(Boolean).join(", ") || "Connection",
                avatarUrl: profile?.avatarUrl ?? null,
                preview: latest?.body
                  ? parseReplyPayload(latest.body).text
                  : statusTag === "pending"
                  ? row.is_incoming_pending
                    ? "Request pending. Open to respond."
                    : "Awaiting response."
                  : statusTag === "declined"
                  ? "Request declined."
                  : statusTag === "cancelled"
                  ? "Request cancelled."
                  : "No messages yet.",
                updatedAt: latest?.createdAt || row.created_at || new Date().toISOString(),
                unreadCount: latest && latest.senderId && latest.senderId !== user.id ? 1 : 0,
                badge: "Connection",
                otherUserId: row.other_user_id,
                eventId: null,
                groupId: null,
              } satisfies ThreadRow;
            });

            const fallbackTrips: ThreadRow[] = acceptedTripIds.map((tripId) => {
              const trip = fallbackTripsById[tripId];
              return {
                threadId: `trip:${tripId}`,
                dbThreadId: null,
                kind: "trip",
                contextTag: "trip_join_request",
                statusTag: "active",
                hasPendingRequest: false,
                metaLabel: "",
                title: trip?.destination_city ? `Trip to ${trip.destination_city}` : "Trip chat",
                subtitle: parseTripLabel(trip ?? null),
                avatarUrl: null,
                preview: "Trip thread",
                updatedAt: acceptedTripUpdatedAtById[tripId] || trip?.start_date || new Date().toISOString(),
                unreadCount: 0,
                badge: "Trip",
                otherUserId: null,
                eventId: null,
                groupId: null,
              } satisfies ThreadRow;
            });

            mergedThreads = collapseDuplicateInboxThreads(
              [...fallbackConnections, ...fallbackTrips].sort((a, b) => toTime(b.updatedAt) - toTime(a.updatedAt))
            );
          }
        }

        if (!cancelled) {
          setArchivedThreads((prev) => ({ ...prev, ...archivedFromDb }));
          setMutedUntilByThread((prev) => {
            const merged = { ...prev, ...mutedFromDb };
            const now = Date.now();
            return Object.fromEntries(Object.entries(merged).filter(([, until]) => toTime(until) > now));
          });
          setPinnedThreads((prev) => ({ ...prev, ...pinnedFromDb }));
          setThreadContextsByDbId(localContextsByThreadId);
          setThreads(mergedThreads);
          perfMark(`inbox-ready(${mergedThreads.length} threads)`);
          setActiveThreadToken((prev) => {
            const validPrev = prev && mergedThreads.some((row) => row.threadId === prev);
            if (validPrev) return prev;
            // Don't clobber a URL-requested thread token with the first inbox item
            if (prev) return prev;
            // On mobile, don't auto-open the first thread — user taps explicitly
            if (typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches) return null;
            return mergedThreads[0]?.threadId ?? null;
          });
          setThreadsHydrated(true);
          setLoading(false);
        }
      } catch (e: unknown) {
        if (!cancelled) {
          setError(e instanceof Error ? toUserMessage(e.message) : "Failed to load inbox.");
          setThreads([]);
          setThreadContextsByDbId({});
          setComposeConnectionTargets([]);
          setComposeTripTargets([]);
          setThreadsHydrated(true);
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [reloadTick, router]);

  // Handle ?to=<userId> without activity=1 — find and open the thread for that user
  useEffect(() => {
    if (!requestedToUserId || searchParams.get("activity") === "1") return;
    if (!meId) return;

    // First try the in-memory list (instant if already loaded)
    const existingThread = threads.find((t) => t.otherUserId === requestedToUserId);
    if (existingThread) {
      const nextParams = new URLSearchParams(searchParams.toString());
      nextParams.delete("to");
      nextParams.set("thread", existingThread.threadId);
      router.replace(`/messages?${nextParams.toString()}`, { scroll: false });
      return;
    }

    // Fall back to DB lookup — find any direct or connection thread between the two users
    let cancelled = false;
    (async () => {
      try {
        // Look for a direct thread shared with this user via thread_participants
        const partRes = await supabase
          .from("thread_participants")
          .select("thread_id")
          .eq("user_id", meId)
          .limit(200);
        if (cancelled || partRes.error || !partRes.data?.length) return;

        const myThreadIds = (partRes.data as Array<{ thread_id?: string | null }>)
          .map((r) => r.thread_id ?? "").filter(Boolean);
        if (!myThreadIds.length) return;

        // Find threads that the target user also participates in and are direct type
        const otherPartRes = await supabase
          .from("thread_participants")
          .select("thread_id")
          .eq("user_id", requestedToUserId)
          .in("thread_id", myThreadIds.slice(0, 200));
        if (cancelled || otherPartRes.error || !otherPartRes.data?.length) return;

        const sharedThreadIds = (otherPartRes.data as Array<{ thread_id?: string | null }>)
          .map((r) => r.thread_id ?? "").filter(Boolean);
        if (!sharedThreadIds.length) return;

        const threadRes = await supabase
          .from("threads")
          .select("id,thread_type,connection_id")
          .in("id", sharedThreadIds.slice(0, 50))
          .in("thread_type", ["direct", "connection"])
          .limit(1)
          .maybeSingle();
        if (cancelled || threadRes.error || !threadRes.data) return;

        const t = threadRes.data as { id?: string; thread_type?: string; connection_id?: string | null };
        const token = t.thread_type === "connection" && t.connection_id
          ? `conn:${t.connection_id}`
          : `direct:${t.id}`;

        if (!cancelled) {
          const nextParams = new URLSearchParams(searchParams.toString());
          nextParams.delete("to");
          nextParams.set("thread", token);
          router.replace(`/messages?${nextParams.toString()}`, { scroll: false });
        }
      } catch { /* non-fatal */ }
    })();
    return () => { cancelled = true; };
  }, [requestedToUserId, meId, searchParams, threads, router]);

  // Handle ?to=<userId>&activity=1 — direct invite from profile page for non-connected users
  useEffect(() => {
    if (!requestedToUserId || searchParams.get("activity") !== "1") return;
    if (!meId || activityComposerOpen) return;
    // Check if we already have a thread for this user
    const existingThread = threads.find((t) => t.otherUserId === requestedToUserId);
    if (existingThread) return; // will be handled by normal thread selection + activity=1 effect
    let cancelled = false;
    (async () => {
      try {
        const profileRes = await supabase
          .from("profiles")
          .select("display_name,avatar_url,city,country")
          .eq("user_id", requestedToUserId)
          .maybeSingle();
        if (cancelled) return;
        const p = profileRes.data as { display_name?: string; avatar_url?: string; city?: string; country?: string } | null;
        setActiveMeta({
          kind: "direct" as never,
          contextTag: "regular_chat",
          statusTag: "inactive",
          title: p?.display_name ?? "Member",
          subtitle: [p?.city, p?.country].filter(Boolean).join(", ") || "",
          avatarUrl: p?.avatar_url ?? null,
          badge: null,
          otherUserId: requestedToUserId,
          connectionId: null,
          tripId: null,
          threadId: null,
          messagingState: "inactive",
          activatedAt: null,
          activationCycleStart: null,
          activationCycleEnd: null,
          hasAcceptedInteraction: false,
          isRelationshipPending: false,
          serviceInquiryId: null,
          serviceInquiryRequesterId: null,
          serviceInquiryRecipientId: null,
        } as never);
        setActivityComposerOpen(true);
        const nextParams = new URLSearchParams(searchParams.toString());
        nextParams.delete("activity");
        nextParams.delete("to");
        const nextQuery = nextParams.toString();
        router.replace(nextQuery ? `/messages?${nextQuery}` : "/messages", { scroll: false });
      } catch { /* non-fatal */ }
    })();
    return () => { cancelled = true; };
  }, [requestedToUserId, searchParams, meId, activityComposerOpen, threads, router]);

  useEffect(() => {
    if (!requestedThreadToken) return;
    const parsed = parseThreadToken(requestedThreadToken);
    const knownThread = threads.some((thread) => thread.threadId === requestedThreadToken);
    if (!knownThread && !parsed) return;
    if (parsed && !searchParams.get("kind")) {
      setKindFilter((prev) => {
        const nextKind = normalizeThreadKindFilter(parsed.kind);
        return prev === nextKind ? prev : nextKind;
      });
    }
    setActiveThreadToken((prev) => (prev === requestedThreadToken ? prev : requestedThreadToken));
  }, [requestedThreadToken, searchParams, threads]);

  useEffect(() => {
    const requestedKind = parseInboxKindFilter(searchParams.get("kind"));
    const nextKind = requestedKind ?? "connection";
    setKindFilter((prev) => (prev === nextKind ? prev : nextKind));
    const requestedTab = parseFilterTab(searchParams.get("tab"));
    const nextTab = requestedTab ?? defaultInboxTabForKind(nextKind);
    setActiveTab((prev) => (prev === nextTab ? prev : nextTab));
  }, [searchParams]);

  const selectFilterTab = useCallback(
    (tab: FilterTab) => {
      setActiveTab(tab);
      setInboxFilterMenuOpen(false);
      router.replace(buildInboxUrl({ tab }), { scroll: false });
    },
    [buildInboxUrl, router]
  );

  const selectKindFilter = useCallback(
    (kind: InboxKindFilter) => {
      setKindFilter(kind);
      setInboxFilterMenuOpen(false);
      const nextTab = normalizeInboxTabForKind(kind, "active");
      setActiveTab(nextTab);
      // Always clear the active thread when switching filters so mobile shows inbox
      setActiveThreadToken(null);
      setMobileThreadOpen(false);
      router.replace(buildInboxUrl({ kind, tab: nextTab, threadToken: null }), { scroll: false });
    },
    [buildInboxUrl, router]
  );

  const selectArchivedFilter = useCallback(() => {
    setInboxFilterMenuOpen(false);
    setKindFilter("all");
    setActiveTab("archived");
    router.replace(buildInboxUrl({ kind: "all", tab: "archived" }), { scroll: false });
  }, [buildInboxUrl, router]);

  const selectArchiveKindFilter = useCallback(
    (kind: InboxKindFilter) => {
      setKindFilter(kind);
      setActiveTab("archived");
      router.replace(buildInboxUrl({ kind, tab: "archived" }), { scroll: false });
    },
    [buildInboxUrl, router]
  );

  const [mobileThreadOpen, setMobileThreadOpen] = useState(() => Boolean(requestedThreadToken));

  // Keep mobileThreadOpen in sync when URL thread param changes (e.g. deep links, router navigation)
  useEffect(() => {
    if (requestedThreadToken) setMobileThreadOpen(true);
    else setMobileThreadOpen(false);
  }, [requestedThreadToken]);

  useEffect(() => {
    if (!meId || !activeThreadToken) {
      setActiveMeta(null);
      setContactSidebar(null);
      setContactSidebarError(null);
      setChatBookingOpen(false);
      setChatBookingAvailable(false);
      setActiveMessages([]);
      setConnectionEventsFeed([]);
      setConnectionEventsFeedLoading(false);
      setFeedLightboxUrl(null);
      setThreadError(null);
      setActiveLastReadAt(null);
      setActivePeerLastReadAt(null);
      setActiveFallbackContext(null);
      setOpenMessageMenuId(null);
      setOpenThreadRowMenuId(null);
      setReplyTo(null);
      setHighlightedMessageId(null);
      setComposerEmojiOpen(false);
      setThreadBody("");
      threadBodyRef.current = "";
      setThreadBodyLen(0);
      syncComposerLen(0);
      if (composerTextareaRef.current) composerTextareaRef.current.value = "";
      setMessageReactions({});
      setThreadLoading(false);
      return;
    }
    setOpenMessageMenuId(null);
    setOpenThreadRowMenuId(null);
    setChatBookingOpen(false);
    setReplyTo(null);
    setHighlightedMessageId(null);
    setComposerEmojiOpen(false);
    let draft = threadDraftsRef.current[activeThreadToken] ?? "";
    if (!draft) {
      try {
        const raw = window.localStorage.getItem(LOCAL_THREAD_DRAFTS_STORAGE_KEY);
        const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {};
        draft = parsed[activeThreadToken] ?? "";
        if (draft) threadDraftsRef.current = { ...threadDraftsRef.current, [activeThreadToken]: draft };
      } catch { /* ignore */ }
    }
    setThreadBody(draft);
    threadBodyRef.current = draft;
    setThreadBodyLen(draft.length);
    syncComposerLen(draft.length);
    if (composerTextareaRef.current) composerTextareaRef.current.value = draft;
    void loadThreadByToken(activeThreadToken, meId);
  }, [activeThreadToken, loadThreadByToken, meId, reloadTick]);

  // Fetch request-linked chat entitlement (grants free chat after activity/trip acceptance)
  useEffect(() => {
    // Use activeMeta.threadId, or fall back to the first real thread ID from stored contexts
    const ctxThreadId = Object.values(threadContextsByDbId)
      .flat()
      .find((c) => c.threadId && !c.threadId.startsWith("conn:"))?.threadId ?? null;
    const threadId = activeMeta?.threadId ?? ctxThreadId ?? null;
    if (!threadId || !meId) {
      setActiveThreadEntitlement(null);
      return;
    }
    let cancelled = false;
    supabase.rpc("cx_get_thread_entitlement", { p_thread_id: threadId, p_user_id: meId }).then(({ data, error }) => {
      if (cancelled || error) return;
      const row = Array.isArray(data) ? (data[0] ?? null) : (data ?? null);
      if (!row) { setActiveThreadEntitlement(null); return; }
      const r = row as { effective_status: string; opens_at: string; expires_at: string };
      setActiveThreadEntitlement({ effectiveStatus: r.effective_status, opensAt: r.opens_at, expiresAt: r.expires_at });
    });
    return () => { cancelled = true; };
  }, [activeMeta?.threadId, activeThreadToken, threadContextsByDbId, meId]);

  useEffect(() => {
    let cancelled = false;
    const targetUserId = activeMeta?.otherUserId;
    if (!targetUserId) {
      setContactSidebar(null);
      setContactSidebarError(null);
      setContactSidebarLoading(false);
      return;
    }

    setContactSidebarLoading(true);
    setContactSidebar(null);
    setContactSidebarError(null);

    (async () => {
      try {
        const fullProfileRes = await supabase
          .from("profiles")
          .select(
            [
              "user_id",
              "display_name",
              "avatar_url",
              "city",
              "country",
              "roles",
              "languages",
              "dance_styles",
              "dance_skills",
              "interests",
              "availability",
              "verified",
              "verified_label",
              "connections_count",
              "can_host",
              "hosting_status",
              "max_guests",
              "hosting_last_minute_ok",
              "hosting_preferred_guest_gender",
              "hosting_kid_friendly",
              "hosting_pet_friendly",
              "hosting_smoking_allowed",
              "hosting_sleeping_arrangement",
              "hosting_guest_share",
              "hosting_transit_access",
            ].join(",")
          )
          .eq("user_id", targetUserId)
          .maybeSingle();

        let profileRecord: Record<string, unknown> | null = null;
        if (fullProfileRes.error) {
          if (!isSchemaMissingMessage(fullProfileRes.error.message)) {
            throw new Error(fullProfileRes.error.message);
          }
          const fallbackProfileRes = await supabase
            .from("profiles")
            .select(
              [
                "user_id",
                "display_name",
                "avatar_url",
                "city",
                "country",
                "roles",
                "languages",
                "dance_styles",
                "dance_skills",
                "interests",
                "availability",
                "verified",
                "verified_label",
                "connections_count",
              ].join(",")
            )
            .eq("user_id", targetUserId)
            .maybeSingle();
          if (fallbackProfileRes.error) throw new Error(fallbackProfileRes.error.message);
          profileRecord = fallbackProfileRes.data ? asRecord(fallbackProfileRes.data) : null;
        } else {
          profileRecord = fullProfileRes.data ? asRecord(fullProfileRes.data) : null;
        }

        if (!profileRecord) throw new Error("Member profile not found.");

        const fetchReferenceRowsForRecipient = async (columns: Array<"recipient_id" | "to_user_id" | "target_id">) => {
          const merged: Array<Record<string, unknown>> = [];
          const seen = new Set<string>();
          for (const column of columns) {
            const res = await supabase
              .from("references")
              .select(`id,sentiment,rating,context_tag,entity_type,context,${column}`)
              .eq(column, targetUserId)
              .limit(800);
            if (res.error) {
              if (isSchemaMissingMessage(res.error.message)) continue;
              throw new Error(res.error.message);
            }
            for (const row of (res.data ?? []) as Array<Record<string, unknown>>) {
              const id = asString(row.id);
              if (!id || seen.has(id)) continue;
              seen.add(id);
              merged.push(row);
            }
          }
          return merged;
        };

        const [refsRows, tripsJoinedRes, hostingRes, mediaItems] = await Promise.all([
          fetchReferenceRowsForRecipient(["recipient_id", "to_user_id", "target_id"]),
          targetUserId ? supabase.from("trip_requests").select("id", { count: "exact", head: true }).eq("requester_id", targetUserId).eq("status", "accepted") : Promise.resolve({ count: 0, data: null, error: null }),
          supabase
            .from("hosting_requests")
            .select("id", { count: "exact", head: true })
            .eq("status", "accepted")
            .or(
              `and(request_type.eq.request_hosting,recipient_user_id.eq.${targetUserId}),and(request_type.eq.offer_to_host,sender_user_id.eq.${targetUserId})`
            ),
          fetchProfileMedia(supabase, { userId: targetUserId }).catch(() => [] as ProfileMediaItem[]),
        ]);
        const referencesByContext: Record<ReferenceContextTag, number> = emptyReferenceContextCounts();
        let referencesTotal = 0;
        let referencesPositive = 0;

        refsRows.forEach((row) => {
          referencesTotal += 1;
          const sentimentRaw = asString(row.sentiment ?? row.rating).toLowerCase();
          if (sentimentRaw === "positive" || sentimentRaw === "4" || sentimentRaw === "5") {
            referencesPositive += 1;
          }
          const ctxRaw = asString(row.context_tag ?? row.entity_type ?? row.context ?? "collaborate");
          const context = normalizeReferenceContext(ctxRaw);
          referencesByContext[context] += 1;
        });

        let tripsJoinedAccepted = 0;
        if (!tripsJoinedRes.error) {
          tripsJoinedAccepted = tripsJoinedRes.count ?? 0;
        } else if (!isSchemaMissingMessage(tripsJoinedRes.error.message)) {
          throw new Error(tripsJoinedRes.error.message);
        }

        let hostingAccepted = 0;
        if (!hostingRes.error) {
          hostingAccepted = hostingRes.count ?? 0;
        } else if (!isSchemaMissingMessage(hostingRes.error.message)) {
          throw new Error(hostingRes.error.message);
        }

        if (cancelled) return;

        setContactSidebar({
          userId: targetUserId,
          displayName: asString(profileRecord.display_name || "Member") || "Member",
          avatarUrl: typeof profileRecord.avatar_url === "string" ? profileRecord.avatar_url : null,
          city: asString(profileRecord.city),
          country: asString(profileRecord.country),
          roles: asStringArrayLoose(profileRecord.roles),
          danceStyles: parseDanceStyleKeys(profileRecord.dance_skills, profileRecord.dance_styles),
          interests: asStringArrayLoose(profileRecord.interests),
          availability: asStringArrayLoose(profileRecord.availability),
          languages: asStringArrayLoose(profileRecord.languages),
          referencesTotal,
          referencesPositive,
          referencesByContext,
          tripsJoinedAccepted,
          hostingAccepted,
          connectionsCount:
            typeof profileRecord.connections_count === "number" && Number.isFinite(profileRecord.connections_count)
              ? profileRecord.connections_count
              : 0,
          canHost: profileRecord.can_host === true,
          hostingStatus:
            typeof profileRecord.hosting_status === "string" && profileRecord.hosting_status.trim().length > 0
              ? profileRecord.hosting_status
              : "inactive",
          maxGuests:
            typeof profileRecord.max_guests === "number" && Number.isFinite(profileRecord.max_guests)
              ? profileRecord.max_guests
              : null,
          hostingLastMinuteOk: profileRecord.hosting_last_minute_ok === true,
          hostingPreferredGuestGender: normalizeHostingPreferredGuestGender(profileRecord.hosting_preferred_guest_gender),
          hostingKidFriendly: profileRecord.hosting_kid_friendly === true,
          hostingPetFriendly: profileRecord.hosting_pet_friendly === true,
          hostingSmokingAllowed: profileRecord.hosting_smoking_allowed === true,
          hostingSleepingArrangement: normalizeHostingSleepingArrangement(profileRecord.hosting_sleeping_arrangement),
          hostingGuestShare:
            typeof profileRecord.hosting_guest_share === "string" && profileRecord.hosting_guest_share.trim().length > 0
              ? profileRecord.hosting_guest_share
              : null,
          hostingTransitAccess:
            typeof profileRecord.hosting_transit_access === "string" && profileRecord.hosting_transit_access.trim().length > 0
              ? profileRecord.hosting_transit_access
              : null,
          verified: profileRecord.verified === true,
          verifiedLabel:
            typeof profileRecord.verified_label === "string" && profileRecord.verified_label.trim().length > 0
              ? profileRecord.verified_label
              : null,
          mediaItems,
        });
      } catch (e: unknown) {
        if (cancelled) return;
        setContactSidebar(null);
        setContactSidebarError(e instanceof Error ? toUserMessage(e.message) : "Failed to load member details.");
      } finally {
        if (!cancelled) setContactSidebarLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeMeta?.otherUserId]);

  useEffect(() => {
    let cancelled = false;
    const targetUserId = activeMeta?.otherUserId;
    const roles = contactSidebar?.roles ?? [];

    if (!targetUserId || targetUserId === meId || !contactSidebar || !hasTeacherBadgeRole(roles)) {
      setChatBookingAvailable(false);
      return;
    }

    (async () => {
      try {
        const [teacherProfileRes, availabilityRes] = await Promise.all([
          supabase
            .from("teacher_profiles")
            .select("teacher_profile_enabled,is_public,teacher_profile_trial_ends_at")
            .eq("user_id", targetUserId)
            .maybeSingle(),
          supabase
            .from("teacher_session_availability")
            .select("id", { count: "exact", head: true })
            .eq("teacher_id", targetUserId)
            .eq("is_available", true)
            .gte("availability_date", new Date().toISOString().slice(0, 10)),
        ]);

        if (teacherProfileRes.error) throw new Error(teacherProfileRes.error.message);

        const teacherProfile = teacherProfileRes.data as {
          teacher_profile_enabled?: boolean;
          teacher_profile_trial_ends_at?: string | null;
          is_public?: boolean;
        } | null;

        const canBook = Boolean(
          teacherProfile?.is_public === true &&
            !availabilityRes.error &&
            (availabilityRes.count ?? 0) > 0 &&
            canUseTeacherProfile({
              roles,
              teacherProfileEnabled: teacherProfile?.teacher_profile_enabled === true,
              trialEndsAt:
                typeof teacherProfile?.teacher_profile_trial_ends_at === "string"
                  ? teacherProfile.teacher_profile_trial_ends_at
                  : null,
              isVerified: isPaymentVerified({
                verified: contactSidebar.verified,
                verified_label: contactSidebar.verifiedLabel,
              }),
            })
        );

        if (!cancelled) setChatBookingAvailable(canBook);
      } catch {
        if (!cancelled) setChatBookingAvailable(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeMeta?.otherUserId, contactSidebar, meId]);

  useEffect(() => {
    let cancelled = false;
    const targetUserId = activeMeta?.otherUserId;
    if (!meId || !targetUserId) {
      setActiveReferencePrompt(null);
      setSubmittedReferenceState({ contextTags: new Set<ReferenceContextTag>(), latestSubmittedAt: null });
      return;
    }

    (async () => {
      try {
        const accessToken = await resolveAccessToken();

        const syncRes = await fetch("/api/references/prompts/sync", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });
        const syncPayload = (await syncRes.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
        if (!syncRes.ok || !syncPayload?.ok) {
          const errorMessage = syncPayload?.error ?? "Failed to sync reference prompts.";
          if (!isSchemaMissingMessage(errorMessage)) {
            throw new Error(errorMessage);
          }
        }

        const nowIso = new Date().toISOString();
        const [promptRes, authoredRefsRes] = await Promise.all([
          supabase
            .from("reference_requests")
            .select("id,peer_user_id,context_tag,source_table,source_id,due_at,expires_at,status")
            .eq("user_id", meId)
            .eq("peer_user_id", targetUserId)
            .eq("status", "pending")
            .lte("due_at", nowIso)
            .gte("expires_at", nowIso)
            .order("due_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from("references")
            .select("id,created_at,context_tag,context,entity_type")
            .eq("author_id", meId)
            .eq("recipient_id", targetUserId)
            .order("created_at", { ascending: false })
            .limit(100),
        ]);

        if (promptRes.error) {
          if (isSchemaMissingMessage(promptRes.error.message)) {
            if (!cancelled) {
              setActiveReferencePrompt(null);
              setSubmittedReferenceState({ contextTags: new Set<ReferenceContextTag>(), latestSubmittedAt: null });
            }
            return;
          }
          throw new Error(promptRes.error.message);
        }

        if (authoredRefsRes.error && !isSchemaMissingMessage(authoredRefsRes.error.message)) {
          throw new Error(authoredRefsRes.error.message);
        }

        const submittedTags = new Set<ReferenceContextTag>();
        let latestSubmittedAt: string | null = null;
        for (const rawRow of ((authoredRefsRes.data ?? []) as Array<Record<string, unknown>>)) {
          const row = asRecord(rawRow);
          const context = normalizeReferenceContext(
            asString(row.context_tag ?? row.context ?? row.entity_type ?? "collaborate")
          );
          submittedTags.add(context);
          const createdAt = asString(row.created_at);
          if (createdAt && (!latestSubmittedAt || createdAt > latestSubmittedAt)) {
            latestSubmittedAt = createdAt;
          }
        }

        const row = promptRes.data ? asRecord(promptRes.data) : null;
        if (!row) {
          if (!cancelled) {
            setActiveReferencePrompt(null);
            setSubmittedReferenceState({ contextTags: submittedTags, latestSubmittedAt });
          }
          return;
        }

        const id = asString(row.id);
        const peerUserId = asString(row.peer_user_id);
        const sourceTable = asString(row.source_table);
        const sourceId = asString(row.source_id);
        const dueAt = asString(row.due_at);
        const expiresAt = asString(row.expires_at);
        if (!id || !peerUserId || !sourceTable || !sourceId || !dueAt || !expiresAt) {
          if (!cancelled) {
            setActiveReferencePrompt(null);
            setSubmittedReferenceState({ contextTags: submittedTags, latestSubmittedAt });
          }
          return;
        }

        if (!cancelled) {
          setSubmittedReferenceState({ contextTags: submittedTags, latestSubmittedAt });
          setActiveReferencePrompt({
            id,
            peerUserId,
            contextTag: normalizeReferenceContext(asString(row.context_tag || "collaborate")),
            sourceTable,
            sourceId,
            dueAt,
            expiresAt,
          });
        }
      } catch {
        if (!cancelled) {
          setActiveReferencePrompt(null);
          setSubmittedReferenceState({ contextTags: new Set<ReferenceContextTag>(), latestSubmittedAt: null });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeMeta?.otherUserId, meId, resolveAccessToken]);

  useEffect(() => {
    if (!activeThreadToken) return;
    setThreadDrafts((prev) => {
      const body = threadBodyRef.current;
      const current = prev[activeThreadToken] ?? "";
      if (current === body) return prev;
      const next = { ...prev };
      if (body.trim().length === 0) {
        delete next[activeThreadToken];
      } else {
        next[activeThreadToken] = body;
      }
      return next;
    });
  }, [activeThreadToken, threadBody]);

  useEffect(() => {
    setActivityComposerOpen(false);
    setActivityDraft(DEFAULT_ACTIVITY_DRAFT);
    setActivityBusy(false);
    setActivityNoteOpen(false);
  }, [activeThreadToken]);

  const sendActiveMessage = useCallback(async () => {
    const text = threadBodyRef.current.trim();
    if (!text || !meId || !activeMeta) return;
    const currentComposerLockReason = composerLockReasonRef.current;
    if (currentComposerLockReason) {
      // Surface the reason instead of silently dropping the send. Previously,
      // a stale ref could block sends without any visible feedback.
      setThreadError(currentComposerLockReason);
      return;
    }
    const currentCanSendFreeServiceInquiryFollowup = Boolean(
      activeMeta.contextTag === "service_inquiry" &&
        activeMeta.statusTag === "info_shared" &&
        activeMeta.serviceInquiryId &&
        activeMeta.serviceInquiryRequesterId === meId &&
        !activeMeta.serviceInquiryFollowupUsed
    );
    const isServiceInquiryFollowup = Boolean(
      currentCanSendFreeServiceInquiryFollowup && activeMeta.serviceInquiryId
    );
    const isEventHostPost = activeMeta.kind === "event" && activeMeta.isEventHost;
    const tagPrefix = isEventHostPost ? `[[post_tag:${eventPostTag}]]\n` : "";
    const outboundText = replyTo ? `[[reply:${replyTo.id}]]\n${tagPrefix}${text}` : `${tagPrefix}${text}`;
    setSending(true);
    setThreadError(null);
    const optimisticId = `local-${crypto.randomUUID()}`;
    const optimisticCreatedAt = new Date().toISOString();
    const optimisticMessage: MessageItem = {
      id: optimisticId,
      senderId: meId,
      body: outboundText,
      createdAt: optimisticCreatedAt,
      messageType: "text",
      contextTag: isServiceInquiryFollowup ? "service_inquiry" : "regular_chat",
      statusTag: isServiceInquiryFollowup ? "inquiry_followup_pending" : "active",
      metadata: {},
      status: "sending",
      localOnly: true,
    };
    setActiveMessages((prev) => [...prev, optimisticMessage]);
    // Invalidate cache so next load of this thread fetches fresh messages
    if (activeMeta?.connectionId) connMsgCacheRef.current.delete(activeMeta.connectionId);
    if (activeThreadToken) {
      const previewText = parseReplyPayload(outboundText).text;
      setThreads((prev) =>
        [...prev.map((thread) => (thread.threadId === activeThreadToken ? { ...thread, preview: previewText, updatedAt: optimisticCreatedAt } : thread))].sort(
          (a, b) => toTime(b.updatedAt) - toTime(a.updatedAt)
        )
      );
    }
    setThreadBody("");
    threadBodyRef.current = "";
    setThreadBodyLen(0);
    syncComposerLen(0);
    if (composerTextareaRef.current) composerTextareaRef.current.value = "";

    try {
      if (isServiceInquiryFollowup && activeMeta.serviceInquiryId) {
        const token = await resolveAccessToken();
        const response = await fetch(`/api/service-inquiries/${encodeURIComponent(activeMeta.serviceInquiryId)}/followup`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ body: outboundText }),
        });
        const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
        if (!response.ok || !result?.ok) {
          throw new Error(result?.error ?? "Failed to send follow-up.");
        }
        if (activeThreadToken && meId) {
          await loadThreadByToken(activeThreadToken, meId, { keepNotice: true, background: true });
        }
        await refreshMessagingSummary();
      } else {
        const rpc = await supabase.rpc("cx_send_inbox_message", {
          p_thread_id: activeMeta.threadId ?? null,
          p_connection_id: activeMeta.connectionId ?? null,
          p_body: outboundText,
        });
      if (rpc.error) throw rpc.error;
      const payload = asRecord(rpc.data);
      const returnedThreadId = asString(payload.threadId) || activeMeta.threadId || null;
      const returnedMessagingState = normalizeMessagingState(asString(payload.messagingState), "active");
      const returnedCycleStart = asString(payload.cycleStart) || null;
      const returnedCycleEnd = asString(payload.cycleEnd) || null;
      const returnedActivationStart =
        asString(payload.activationStart) || asString(payload.activationCycleStart) || returnedCycleStart;
      const returnedActivationEnd =
        asString(payload.activationEnd) || asString(payload.activationCycleEnd) || addOneMonthIso(returnedActivationStart);
      const nextSummary: MessagingSummary = {
        plan: asString(payload.plan) === "premium" ? "premium" : "free",
        activeCount: Number(payload.activeCount) || 0,
        activeLimit: Number(payload.activeLimit) || 10,
        monthlyUsed: Number(payload.monthlyUsed) || 0,
          monthlyLimit: Number(payload.monthlyLimit) || 10,
          pendingCount: messagingSummary?.pendingCount ?? 0,
          cycleStart: returnedCycleStart,
          cycleEnd: returnedCycleEnd,
        };
        setMessagingSummary(nextSummary);
        if (activeThreadToken && returnedMessagingState === "active" && returnedActivationStart && returnedActivationEnd) {
          setOptimisticActivatedByThread((prev) => ({
            ...prev,
            [activeThreadToken]: {
              activatedAt: returnedActivationStart,
              activationEnd: returnedActivationEnd,
            },
          }));
        }
        setActiveMeta((prev) =>
          prev
            ? {
                ...prev,
                threadId: returnedThreadId,
                messagingState: returnedMessagingState,
                activatedAt: returnedActivationStart || optimisticCreatedAt,
                activationCycleStart: returnedActivationStart,
                activationCycleEnd: returnedActivationEnd,
              }
            : prev
        );
        if (activeThreadToken) {
          setThreads((prev) =>
            [...prev.map((thread) =>
              thread.threadId === activeThreadToken
                ? {
                    ...thread,
                    dbThreadId: returnedThreadId,
                    preview: parseReplyPayload(outboundText).text,
                    updatedAt: optimisticCreatedAt,
                    messagingState: returnedMessagingState,
                    activatedAt: returnedActivationStart || optimisticCreatedAt,
                    activationCycleStart: returnedActivationStart,
                    activationCycleEnd: returnedActivationEnd,
                  }
                : thread
            )].sort((a, b) => toTime(b.updatedAt) - toTime(a.updatedAt))
          );
        }
      }
      setActiveMessages((prev) =>
        prev.map((message) => (message.id === optimisticId ? { ...message, status: "sent", localOnly: false } : message))
      );
      setReplyTo(null);
      setThreadInfo(null);
    } catch (e: unknown) {
      // Supabase errors are plain objects with a message (e.g. the objectionable-language filter).
      const rawMessage =
        e instanceof Error ? e.message : typeof (e as { message?: unknown })?.message === "string" ? (e as { message: string }).message : "";
      const message = rawMessage || "Failed to send message.";
      if (
        message.toLowerCase().includes("monthly_activation_limit_reached") ||
        message.toLowerCase().includes("monthly activation") ||
        message.toLowerCase().includes("concurrent_active_limit_reached") ||
        message.toLowerCase().includes("concurrent active")
      ) {
        await refreshMessagingSummary();
        if (
          message.toLowerCase().includes("concurrent_active_limit_reached") ||
          message.toLowerCase().includes("concurrent active")
        ) {
          setArchiveToContinueOpen(true);
        }
        setThreadError(message);
        setActiveMessages((prev) =>
          prev.map((item) => (item.id === optimisticId ? { ...item, status: "failed" } : item))
        );
        setFailedSendReasons((prev) => ({ ...prev, [optimisticId]: message }));
        setThreads((prev) =>
          prev.map((thread) =>
            thread.threadId === activeThreadToken ? { ...thread, preview: "Failed to send message." } : thread
          )
        );
      } else {
        setThreadError(message);
        setActiveMessages((prev) =>
          prev.map((item) => (item.id === optimisticId ? { ...item, status: "failed" } : item))
        );
        setFailedSendReasons((prev) => ({ ...prev, [optimisticId]: message }));
        setThreads((prev) =>
          prev.map((thread) =>
            thread.threadId === activeThreadToken ? { ...thread, preview: "Failed to send message." } : thread
          )
        );
      }
    } finally {
      setSending(false);
    }
  }, [
    activeMeta,
    activeThreadToken,
    loadThreadByToken,
    meId,
    messagingSummary?.pendingCount,
    refreshMessagingSummary,
    replyTo,
    resolveAccessToken,
  ]);

  const submitActivityInvite = useCallback(async () => {
    if (!activeMeta?.otherUserId || !meId) return;
    const isDirectInvite = !activeMeta?.threadId && !activeMeta?.connectionId;
    setActivityBusy(true);
    setActivityComposerError(null);
    setThreadInfo(null);
    try {
      const usesDateRange = activityUsesDateRange(activityDraft.activityType);
      const startAt = activityDraft.dateMode === "set" ? activityDraft.startAt || null : null;
      const endAt = activityDraft.dateMode === "set" && usesDateRange ? activityDraft.endAt || null : null;
      if (activityDraft.dateMode === "set" && !startAt) {
        throw new Error(usesDateRange ? "Choose a start date." : "Choose a date.");
      }
      if (activityDraft.dateMode === "set" && usesDateRange && !endAt) {
        throw new Error("Choose an end date.");
      }

      const accessToken = await resolveAccessToken();

      const response = await fetch("/api/activities", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          threadId: activeMeta.threadId || undefined,
          connectionId: activeMeta.connectionId || undefined,
          recipientUserId: activeMeta.otherUserId,
          activityType: activityDraft.activityType,
          note: activityDraft.note || null,
          startAt,
          endAt,
          linkedMemberUserId: activitySupportsLinkedMember ? activityDraft.linkedMemberUserId || null : null,
          ...(isDirectInvite ? { directInvite: true } : {}),
        }),
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; id?: string; threadId?: string | null } | null;
      if (!response.ok || !result?.ok) {
        throw new Error(result?.error ?? "Failed to create activity.");
      }

      const resolvedThreadId = typeof result?.threadId === "string" && result.threadId ? result.threadId : activeMeta.threadId;
      if (!resolvedThreadId) throw new Error("Missing thread for activity.");

      setActivityComposerOpen(false);
      setActivityDraft(DEFAULT_ACTIVITY_DRAFT);
      setActivityLinkedPickerOpen(false);
      setActivityLinkedMemberQuery("");
      setActiveMeta((prev) => (prev ? { ...prev, threadId: resolvedThreadId } : prev));
      const nowIso = new Date().toISOString();
      const optimisticContextId = typeof result?.id === "string" && result.id ? `activity:${result.id}` : `activity:optimistic:${Date.now()}`;
      const optimisticContext: ThreadContextItem = {
        id: optimisticContextId,
        threadId: resolvedThreadId,
        sourceTable: "activities",
        sourceId: typeof result?.id === "string" && result.id ? result.id : optimisticContextId,
        contextTag: "activity",
        statusTag: "pending",
        title: activityTypeLabel(activityDraft.activityType),
        city: null,
        startDate: startAt ? startAt.slice(0, 10) : null,
        endDate: endAt ? endAt.slice(0, 10) : null,
        requesterId: meId,
        recipientId: activeMeta.otherUserId,
        metadata: {
          activity_type: activityDraft.activityType,
          title: activityTypeLabel(activityDraft.activityType),
          note: activityDraft.note || null,
          start_at: startAt,
          end_at: endAt,
          activity_id: typeof result?.id === "string" ? result.id : null,
        },
        updatedAt: nowIso,
        createdAt: nowIso,
      };
      setThreadContextsByDbId((prev) => {
        const current = prev[resolvedThreadId] ?? [];
        const next = [optimisticContext, ...current.filter((item) => !(item.sourceTable === optimisticContext.sourceTable && item.sourceId === optimisticContext.sourceId))];
        return { ...prev, [resolvedThreadId]: next };
      });
      setThreads((prev) =>
        prev.map((thread) =>
          thread.threadId === activeThreadToken || thread.dbThreadId === resolvedThreadId
            ? {
                ...thread,
                dbThreadId: resolvedThreadId,
                hasPendingRequest: true,
                statusTag: "pending",
                contextTag: "activity",
                preview: threadPreviewFromContext(optimisticContext),
                metaLabel: describeContextMeta(optimisticContext),
                updatedAt: nowIso,
              }
            : thread
        )
      );
      // If a linked member was added, also send the same invite to their thread
      const linkedMemberId = activitySupportsLinkedMember ? activityDraft.linkedMemberUserId || null : null;
      if (linkedMemberId) {
        try {
          const linkedMemberThread = threads.find((t) => t.otherUserId === linkedMemberId);
          if (linkedMemberThread) {
            await fetch("/api/activities", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${accessToken}`,
              },
              body: JSON.stringify({
                threadId: linkedMemberThread.dbThreadId || linkedMemberThread.threadId || undefined,
                recipientUserId: linkedMemberId,
                activityType: activityDraft.activityType,
                note: activityDraft.note || null,
                startAt,
                endAt,
                linkedMemberUserId: activeMeta.otherUserId,
              }),
            });
          }
        } catch {
          // Non-fatal: primary invite already sent
        }
      }

      setThreadInfo(`${activityTypeLabel(activityDraft.activityType)} request sent.`);
    } catch (e: unknown) {
      setActivityComposerError(e instanceof Error ? toUserMessage(e.message) : "Failed to create activity.");
    } finally {
      setActivityBusy(false);
    }
  }, [activeMeta, activityDraft, activeThreadToken, activitySupportsLinkedMember, meId, resolveAccessToken, threads]);

  const submitReport = useCallback(async () => {
    if (!activeMeta?.connectionId) return;
    setReportBusy(true);
    setReportError(null);
    try {
      const accessToken = await resolveAccessToken();

      const response = await fetch("/api/connections/action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          connId: activeMeta.connectionId,
          action: "report",
          reason: reportReason,
          note: [reportNote.trim(), reportFromMessageId ? `Message ID: ${reportFromMessageId}` : ""].filter(Boolean).join("\n") || undefined,
          context: "message",
          contextId: reportFromMessageId ?? activeMeta.connectionId,
        }),
      });

      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) {
        throw new Error(result?.error || "Failed to submit report");
      }

      setReportOpen(false);
      setReportNote("");
      setReportReason("Scam or fraud");
      setReportFromMessageId(null);
      setThreadInfo("Report sent. Our moderation team will review it.");
    } catch (e: unknown) {
      setReportError(e instanceof Error ? toUserMessage(e.message) : "Failed to submit report.");
    } finally {
      setReportBusy(false);
    }
  }, [activeMeta?.connectionId, reportFromMessageId, reportNote, reportReason, resolveAccessToken]);

  const upsertThreadPrefs = useCallback(
    async (dbThreadId: string | null, patch: ThreadPrefsPatch) => {
      if (!meId) return false;
      if (!dbThreadId) {
        setThreadPrefsInLocalMode(true);
        return false;
      }

      const payload: Record<string, string | null> = {
        thread_id: dbThreadId,
        user_id: meId,
        role: "member",
      };
      if (patch.archived_at !== undefined) payload.archived_at = patch.archived_at;
      if (patch.muted_until !== undefined) payload.muted_until = patch.muted_until;
      if (patch.pinned_at !== undefined) payload.pinned_at = patch.pinned_at;
      if (patch.last_read_at !== undefined) payload.last_read_at = patch.last_read_at;

      const res = await supabase.from("thread_participants").upsert(payload, {
        onConflict: "thread_id,user_id",
      });
      if (!res.error) {
        setThreadPrefsInLocalMode(false);
        return true;
      }

      if (shouldFallbackPrefs(res.error.message)) {
        setThreadPrefsInLocalMode(true);
        return false;
      }

      throw new Error(res.error.message);
    },
    [meId]
  );

  const archiveThread = useCallback(
    async (threadToken: string, dbThreadId: string | null) => {
      setThreadError(null);
      try {
        if (dbThreadId) {
          const rpc = await supabase.rpc("cx_set_thread_messaging_state", {
            p_thread_id: dbThreadId,
            p_next_state: "archived",
          });
          if (rpc.error) throw rpc.error;
          const payload = asRecord(rpc.data);
          setMessagingSummary((prev) => ({
            plan: asString(payload.plan) === "premium" ? "premium" : prev?.plan ?? "free",
            activeCount: Number(payload.activeCount) || 0,
            activeLimit: Number(payload.activeLimit) || prev?.activeLimit || 10,
            monthlyUsed: Number(payload.monthlyUsed) || prev?.monthlyUsed || 0,
            monthlyLimit: Number(payload.monthlyLimit) || prev?.monthlyLimit || 10,
            pendingCount: prev?.pendingCount ?? 0,
            cycleStart: asString(payload.cycleStart) || prev?.cycleStart || null,
            cycleEnd: asString(payload.cycleEnd) || prev?.cycleEnd || null,
          }));
        } else {
          await upsertThreadPrefs(dbThreadId, { archived_at: new Date().toISOString() });
        }
        setArchivedThreads((prev) => ({ ...prev, [threadToken]: true }));
        setThreads((prev) =>
          prev.map((thread) =>
            thread.threadId === threadToken ? { ...thread, messagingState: "archived" } : thread
          )
        );
        setActiveMeta((prev) =>
          prev && activeThreadToken === threadToken ? { ...prev, messagingState: "archived" } : prev
        );
        setThreadInfo("Thread archived. Use thread actions to unarchive.");

        if (activeThreadToken === threadToken) {
          const next = threads.find((item) => item.threadId !== threadToken && !archivedThreads[item.threadId]);
          if (next) {
            setActiveThreadToken(next.threadId);
            router.replace(buildInboxUrl({ threadToken: next.threadId }));
          } else {
            setActiveThreadToken(null);
            router.replace(buildInboxUrl({ threadToken: null }));
          }
        }
      } catch (e: unknown) {
        setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to archive thread.");
      }
    },
    [activeThreadToken, archivedThreads, buildInboxUrl, router, threads, upsertThreadPrefs]
  );

  const unarchiveThread = useCallback(
    async (threadToken: string, dbThreadId: string | null) => {
      setThreadError(null);
      try {
        if (dbThreadId) {
          const rpc = await supabase.rpc("cx_set_thread_messaging_state", {
            p_thread_id: dbThreadId,
            p_next_state: "inactive",
          });
          if (rpc.error) throw rpc.error;
          const payload = asRecord(rpc.data);
          setMessagingSummary((prev) => ({
            plan: asString(payload.plan) === "premium" ? "premium" : prev?.plan ?? "free",
            activeCount: Number(payload.activeCount) || 0,
            activeLimit: Number(payload.activeLimit) || prev?.activeLimit || 10,
            monthlyUsed: Number(payload.monthlyUsed) || prev?.monthlyUsed || 0,
            monthlyLimit: Number(payload.monthlyLimit) || prev?.monthlyLimit || 10,
            pendingCount: prev?.pendingCount ?? 0,
            cycleStart: asString(payload.cycleStart) || prev?.cycleStart || null,
            cycleEnd: asString(payload.cycleEnd) || prev?.cycleEnd || null,
          }));
        } else {
          await upsertThreadPrefs(dbThreadId, { archived_at: null });
        }
        setArchivedThreads((prev) => {
          if (!prev[threadToken]) return prev;
          const copy = { ...prev };
          delete copy[threadToken];
          return copy;
        });
        setThreads((prev) =>
          prev.map((thread) =>
            thread.threadId === threadToken ? { ...thread, messagingState: "inactive" } : thread
          )
        );
        setActiveMeta((prev) =>
          prev && activeThreadToken === threadToken ? { ...prev, messagingState: "inactive" } : prev
        );
        setThreadInfo("Thread restored.");
      } catch (e: unknown) {
        setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to restore thread.");
      }
    },
    [activeThreadToken, upsertThreadPrefs]
  );

  const muteThreadForHours = useCallback(
    async (threadToken: string, dbThreadId: string | null, hours: number) => {
      setThreadError(null);
      try {
        const until = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
        await upsertThreadPrefs(dbThreadId, { muted_until: until });
        setMutedUntilByThread((prev) => ({ ...prev, [threadToken]: until }));
        setThreadInfo(`Notifications muted for ${hours}h.`);
      } catch (e: unknown) {
        setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to mute thread.");
      }
    },
    [upsertThreadPrefs]
  );

  const muteThreadForever = useCallback(
    async (threadToken: string, dbThreadId: string | null) => {
      setThreadError(null);
      try {
        const until = "9999-12-31T23:59:59.000Z";
        await upsertThreadPrefs(dbThreadId, { muted_until: until });
        setMutedUntilByThread((prev) => ({ ...prev, [threadToken]: until }));
        setThreadInfo("Notifications muted forever.");
      } catch (e: unknown) {
        setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to mute thread.");
      }
    },
    [upsertThreadPrefs]
  );

  const unmuteThread = useCallback(
    async (threadToken: string, dbThreadId: string | null) => {
      setThreadError(null);
      try {
        await upsertThreadPrefs(dbThreadId, { muted_until: null });
        setMutedUntilByThread((prev) => {
          if (!prev[threadToken]) return prev;
          const copy = { ...prev };
          delete copy[threadToken];
          return copy;
        });
        setThreadInfo("Notifications unmuted.");
      } catch (e: unknown) {
        setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to unmute thread.");
      }
    },
    [upsertThreadPrefs]
  );

  const togglePinnedMessage = useCallback(
    (message: MessageItem, text: string) => {
      if (!activeThreadToken || !(activeMeta?.kind === "connection" || activeMeta?.kind === "direct")) return;
      const senderName = message.senderId === meId ? "You" : activeMeta.title || "Member";
      let nextPinned = false;
      setPinnedMessagesByThread((prev) => {
        const current = prev[activeThreadToken] ?? [];
        const exists = current.some((item) => item.id === message.id);
        nextPinned = !exists;
        if (exists) {
          const filtered = current.filter((item) => item.id !== message.id);
          if (filtered.length === 0) {
            const copy = { ...prev };
            delete copy[activeThreadToken];
            return copy;
          }
          return { ...prev, [activeThreadToken]: filtered };
        }
        return {
          ...prev,
          [activeThreadToken]: [{ id: message.id, text: toSingleLineText(text, 120), senderName }, ...current].slice(0, 5),
        };
      });
      setThreadInfo(nextPinned ? "Message pinned." : "Message unpinned.");
    },
    [activeMeta, activeThreadToken, meId]
  );

  const pinThread = useCallback(
    async (threadToken: string, dbThreadId: string | null) => {
      setThreadError(null);
      if (!pinnedThreads[threadToken] && Object.keys(pinnedThreads).length >= 5) {
        setThreadInfo("You can pin up to 5 chats.");
        return;
      }
      try {
        await upsertThreadPrefs(dbThreadId, { pinned_at: new Date().toISOString() });
        setPinnedThreads((prev) => ({ ...prev, [threadToken]: true }));
        setThreadInfo("Thread pinned to top.");
      } catch (e: unknown) {
        setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to pin thread.");
      }
    },
    [pinnedThreads, upsertThreadPrefs]
  );

  const unpinThread = useCallback(
    async (threadToken: string, dbThreadId: string | null) => {
      setThreadError(null);
      try {
        await upsertThreadPrefs(dbThreadId, { pinned_at: null });
        setPinnedThreads((prev) => {
          if (!prev[threadToken]) return prev;
          const copy = { ...prev };
          delete copy[threadToken];
          return copy;
        });
        setThreadInfo("Thread unpinned.");
      } catch (e: unknown) {
        setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to unpin thread.");
      }
    },
    [upsertThreadPrefs]
  );

  const setThreadUnreadState = useCallback(
    async (thread: ThreadRow, unread: boolean) => {
      const timestamp = new Date().toISOString();
      const nextCount = unread ? thread.unreadCount : 0;

      setThreads((prev) => prev.map((row) => (row.threadId === thread.threadId ? { ...row, unreadCount: nextCount } : row)));
      setManualUnreadByThread((prev) => {
        if (unread) {
          if (thread.unreadCount > 0) {
            if (!prev[thread.threadId]) return prev;
            const copy = { ...prev };
            delete copy[thread.threadId];
            return copy;
          }
          return { ...prev, [thread.threadId]: true };
        }
        if (!prev[thread.threadId]) return prev;
        const copy = { ...prev };
        delete copy[thread.threadId];
        return copy;
      });
      if (thread.threadId === activeThreadToken) {
        setActiveLastReadAt(timestamp);
      }
      if (unread) {
        setRecentlyUpdatedThreadIds((prev) => ({ ...prev, [thread.threadId]: true }));
        window.setTimeout(() => {
          setRecentlyUpdatedThreadIds((prev) => {
            if (!prev[thread.threadId]) return prev;
            const copy = { ...prev };
            delete copy[thread.threadId];
            return copy;
          });
        }, 1400);
      }

      try {
        if (!unread) {
          await upsertThreadPrefs(thread.dbThreadId, { last_read_at: timestamp });
        }
        setThreadInfo(unread ? "Thread marked as unread." : "Thread marked as read.");
      } catch (e: unknown) {
        setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to update unread state.");
      } finally {
        setOpenThreadRowMenuId(null);
      }
    },
    [activeThreadToken, upsertThreadPrefs]
  );

  const activeDbThreadId = useMemo(() => {
    if (activeMeta?.threadId) return activeMeta.threadId;
    if (!activeThreadToken) return null;
    const fromThreads = threads.find((thread) => thread.threadId === activeThreadToken)?.dbThreadId ?? null;
    if (fromThreads) return fromThreads;
    // Fallback: connection threads with no DB thread use the conn: token as the contexts key
    return activeThreadToken;
  }, [activeMeta?.threadId, activeThreadToken, threads]);

  const activeThreadContexts = useMemo(() => {
    const contexts = activeDbThreadId ? [...(threadContextsByDbId[activeDbThreadId] ?? [])] : [];
    if (activeFallbackContext) {
      const exists = contexts.some((item) => item.sourceTable === activeFallbackContext.sourceTable && item.sourceId === activeFallbackContext.sourceId);
      if (!exists) contexts.push(activeFallbackContext);
    }
    return collapseDuplicateThreadContexts(contexts);
  }, [activeDbThreadId, activeFallbackContext, threadContextsByDbId]);

  const activePendingContext = useMemo(() => {
    if (activeMeta?.kind === "event" || activeMeta?.kind === "group") return null;
    return activeThreadContexts.find((context) => isLivePendingContext(context)) ?? null;
  }, [activeMeta?.kind, activeThreadContexts]);

  // Proactive background merge: when inbox loads, find any empty direct threads that have a sibling and merge them silently.
  useEffect(() => {
    if (!threadsHydrated) return;
    const directThreads = threads.filter((t) => t.kind === "direct" && t.dbThreadId && t.otherUserId);
    const candidates: Array<{ source: ThreadRow; target: ThreadRow }> = [];
    for (const t of directThreads) {
      const hasMessages = Boolean(t.preview?.trim()) || t.messagingState === "active";
      if (hasMessages) continue;
      const sibling = threads.find(
        (s) =>
          (s.kind === "direct" || s.kind === "connection") &&
          s.otherUserId === t.otherUserId &&
          s.dbThreadId !== t.dbThreadId &&
          s.dbThreadId
      );
      if (sibling) candidates.push({ source: t, target: sibling });
    }
    if (candidates.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const { source, target } of candidates) {
        if (cancelled) break;
        try {
          const token = await resolveAccessToken();
          const resp = await fetch("/api/threads/merge", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ sourceThreadId: source.dbThreadId, targetThreadId: target.dbThreadId }),
          });
          const result = (await resp.json().catch(() => null)) as { ok?: boolean } | null;
          if (!cancelled && result?.ok) {
            setThreads((prev) => prev.filter((t) => t.dbThreadId !== source.dbThreadId));
          }
        } catch { /* non-fatal */ }
      }
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadsHydrated]);

  // Auto-merge orphaned activity thread: no messages + pending activity context + sibling thread exists
  useEffect(() => {
    if (threadLoading) return;
    if (activeMessages.length > 0) return;
    if (activeMeta?.kind !== "direct") return;
    const hasActivityCtx = activeThreadContexts.some((c) => c.contextTag === "activity" && c.statusTag === "pending");
    if (!hasActivityCtx) return;
    const otherUserId = activeMeta.otherUserId;
    const currentThreadId = activeDbThreadId;
    if (!otherUserId || !currentThreadId) return;
    const sibling = threads.find(
      (t) => (t.kind === "direct" || t.kind === "connection") && t.otherUserId === otherUserId && t.dbThreadId !== currentThreadId
    );
    if (!sibling?.threadId || !sibling.dbThreadId) return;

    let cancelled = false;
    (async () => {
      try {
        const token = await resolveAccessToken();
        const resp = await fetch("/api/threads/merge", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ sourceThreadId: currentThreadId, targetThreadId: sibling.dbThreadId }),
        });
        const result = (await resp.json().catch(() => null)) as { ok?: boolean } | null;
        if (cancelled) return;
        if (result?.ok) setThreads((prev) => prev.filter((t) => t.dbThreadId !== currentThreadId));
      } catch { /* non-fatal */ }
      if (!cancelled) router.replace(`/messages?thread=${encodeURIComponent(sibling.threadId)}`);
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadLoading, activeMessages.length, activeMeta?.kind, activeMeta?.otherUserId, activeDbThreadId, activeThreadContexts, threads]);
  // Every open request in this thread gets its own row with its own buttons (e.g. a booking AND an info
  // request from the same student). Before, only the first was shown and the other couldn't be answered.
  const pinnedPendingContexts = useMemo(() => {
    if (!activePendingContext) return [];
    const others = activeThreadContexts.filter(
      (context) => context.id !== activePendingContext.id && isLivePendingContext(context)
    );
    return [activePendingContext, ...others];
  }, [activePendingContext, activeThreadContexts]);
  const activePrimaryContext = activePendingContext ?? activeThreadContexts[0] ?? null;
  const chatBookingContextLabel = useMemo(() => {
    const activityContext =
      activePrimaryContext?.contextTag === "activity"
        ? activePrimaryContext
        : activeThreadContexts.find((context) => context.contextTag === "activity") ?? null;
    if (!activityContext) return null;
    const activityType = asString(activityContext.metadata.activity_type);
    return activityType ? `From ${activityTypeLabel(activityType)}` : "From activity";
  }, [activePrimaryContext, activeThreadContexts]);
  const historicalThreadContexts = useMemo(
    () =>
      activeThreadContexts
        .filter((context) => context.contextTag !== "regular_chat" && !isPendingLikeStatus(context.statusTag))
        .sort((a, b) => toTime(a.updatedAt) - toTime(b.updatedAt)),
    [activeThreadContexts]
  );
  const latestCompletedActivityReferenceTag = useMemo(() => {
    const completedActivities = [...historicalThreadContexts]
      .filter((context) => context.contextTag === "activity" && context.statusTag === "completed")
      .sort((a, b) => toTime(b.updatedAt) - toTime(a.updatedAt));
    const latest = completedActivities[0];
    if (!latest) return null;
    const activityType = asString(latest.metadata.activity_type);
    return activityType ? normalizeReferenceContext(activityType) : null;
  }, [historicalThreadContexts]);

  const showThreadPlaceholderSkeleton =
    loading ||
    !threadsHydrated ||
    threadLoading ||
    (Boolean(activeThreadToken) && !activeMeta && !threadError);
  const hasSubmittedLatestCompletedActivityReference = useMemo(() => {
    if (!latestCompletedActivityReferenceTag) return false;
    return submittedReferenceState.contextTags.has(latestCompletedActivityReferenceTag);
  }, [latestCompletedActivityReferenceTag, submittedReferenceState]);
  const activeReferencePromptTag = activeReferencePrompt?.contextTag ?? null;
  const activeReferencePromptCtaLabel = activeReferencePrompt
    ? `Add ${referenceContextLabel(activeReferencePrompt.contextTag)} reference`
    : null;
  const activeServiceInquiryContext = useMemo(
    () => activeThreadContexts.find((context) => context.contextTag === "service_inquiry") ?? null,
    [activeThreadContexts]
  );
  const viewerIsServiceInquiryRequester = Boolean(
    meId && activeServiceInquiryContext && activeServiceInquiryContext.requesterId === meId
  );
  const viewerIsServiceInquiryRecipient = Boolean(
    meId && activeServiceInquiryContext && activeServiceInquiryContext.recipientId === meId
  );
  const serviceInquiryFollowupUsed = Boolean(activeServiceInquiryContext?.metadata.requester_followup_used);
  const canSendFreeServiceInquiryFollowup = Boolean(
    activeServiceInquiryContext &&
      activeServiceInquiryContext.statusTag === "info_shared" &&
      viewerIsServiceInquiryRequester &&
      !serviceInquiryFollowupUsed
  );
  const acceptedInteractionContexts = useMemo(
    () =>
      activeThreadContexts.filter(isChatUnlockingContext),
    [activeThreadContexts]
  );
  const serviceInquiryOwnFlowState = useMemo<ServiceInquiryOwnFlowState | null>(() => {
    if (!activeServiceInquiryContext || acceptedInteractionContexts.length > 0) return null;
    if (activeServiceInquiryContext.statusTag === "pending") return "pending";
    if (activeServiceInquiryContext.statusTag === "inquiry_followup_pending") return "followup_pending";
    if (activeServiceInquiryContext.statusTag === "info_shared" && canSendFreeServiceInquiryFollowup) {
      return "followup_available";
    }
    return null;
  }, [acceptedInteractionContexts.length, activeServiceInquiryContext, canSendFreeServiceInquiryFollowup]);
  const hasAcceptedConnectionContext = useMemo(
    () =>
      acceptedInteractionContexts.some(
        (context) => context.contextTag === "connection_request"
      ),
    [acceptedInteractionContexts]
  );
  const hasAcceptedNonConnectionContext = useMemo(
    () =>
      acceptedInteractionContexts.some(
        (context) => context.contextTag !== "connection_request"
      ),
    [acceptedInteractionContexts]
  );
  const hasHistoricalFreeText = useMemo(
    () => activeMessages.some((message) => (message.messageType ?? "text") === "text"),
    [activeMessages]
  );
  // The other person has already written to me in this chat (e.g. a member replying to the founder's
  // welcome message). A connection request sent later must not lock a conversation that is already going.
  const otherParticipantHasWritten = useMemo(
    () =>
      Boolean(meId) &&
      activeMessages.some(
        (message) => (message.messageType ?? "text") === "text" && Boolean(message.senderId) && message.senderId !== meId && !message.localOnly
      ),
    [activeMessages, meId]
  );
  const [interactionBlocked, setInteractionBlocked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const connectionSourceIds = activeThreadContexts
        .filter((context) => context.sourceTable === "connections")
        .map((context) => context.sourceId)
        .filter(Boolean);
      if (connectionSourceIds.length === 0) {
        setInteractionBlocked(false);
        return;
      }
      const res = await supabase
        .from("connections")
        .select("id,status,blocked_by")
        .in("id", connectionSourceIds);
      if (cancelled) return;
      if (res.error) {
        setInteractionBlocked(false);
        return;
      }
      const blocked = ((res.data ?? []) as Array<Record<string, unknown>>).some((row) => {
        const status = typeof row.status === "string" ? row.status.toLowerCase() : "";
        const blockedBy = row.blocked_by;
        return status === "blocked" || Boolean(blockedBy);
      });
      setInteractionBlocked(blocked);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [activeThreadContexts]);

  useEffect(() => {
    if (!bookingCancelConfirmId) return;
    const timer = window.setTimeout(() => setBookingCancelConfirmId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [bookingCancelConfirmId]);

  async function runBookingCardAction(bookingId: string, action: "accept" | "decline" | "cancel") {
    if (bookingCardBusyId) return;
    if (action === "cancel" && bookingCancelConfirmId !== bookingId) {
      setBookingCancelConfirmId(bookingId);
      return;
    }
    setBookingCardBusyId(bookingId);
    setBookingCancelConfirmId(null);
    setThreadError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const url = action === "cancel"
        ? `/api/teacher-bookings/${encodeURIComponent(bookingId)}/cancel`
        : `/api/teacher-bookings/${encodeURIComponent(bookingId)}/respond`;
      const response = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: action === "cancel" ? undefined : JSON.stringify({ action }),
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Could not update the booking.");
      setThreadInfo(action === "accept" ? "Booking accepted." : action === "decline" ? "Booking declined." : "Booking cancelled.");
      if (meId && activeThreadToken) void loadThreadByToken(activeThreadToken, meId, { keepNotice: true, background: true });
    } catch (actionError) {
      // Before, the reload right after wiped this message, so a failed cancel looked like nothing happened.
      setThreadError(actionError instanceof Error ? toUserMessage(actionError.message) : "Could not update the booking.");
    } finally {
      setBookingCardBusyId(null);
    }
  }

  const updateRequestContext = useCallback(
    async (contextId: string, action: "accept" | "decline" | "cancel", note?: string) => {
      if (!meId) return;
      const context = activeThreadContexts.find((item) => item.id === contextId);
      if (!context || context.statusTag !== "pending") return;

      if (context.contextTag === "service_inquiry" && action === "accept") {
        setRequestActionBusyId(`${context.id}:${action}`);
        setThreadError(null);
        setThreadInfo(null);
        setShareInquiryError(null);
        try {
          await loadOwnTeacherInquiryBlocks();
          setShareInquiryContext(context);
        } catch (loadError) {
          setThreadError(loadError instanceof Error ? toUserMessage(loadError.message) : "Could not load your teacher info blocks.");
        } finally {
          setRequestActionBusyId(null);
        }
        return;
      }

      setRequestActionBusyId(`${context.id}:${action}`);
      setThreadError(null);
      setThreadInfo(null);
      try {
        const token = await resolveAccessToken();

        if (context.contextTag === "connection_request") {
          const actionPayload = action === "accept" ? "accept" : action === "decline" ? "decline" : "cancel";
          const response = await fetch("/api/connections/action", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              connId: context.sourceId,
              action: actionPayload,
              context: "message",
              contextId: context.sourceId,
            }),
          });
          const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
          if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Failed to update request.");
        } else if (context.contextTag === "trip_join_request") {
          const response = await fetch(`/api/trips/requests/${encodeURIComponent(context.sourceId)}`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ action }),
          });
          const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
          if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Failed to update trip request.");
        } else if (context.contextTag === "hosting_request") {
          if (action === "cancel") {
            const response = await fetch(`/api/hosting/requests/${encodeURIComponent(context.sourceId)}/cancel`, {
              method: "POST",
              headers: { Authorization: `Bearer ${token}` },
            });
            const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
            if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Failed to cancel hosting request.");
          } else {
            const response = await fetch(`/api/hosting/requests/${encodeURIComponent(context.sourceId)}/respond`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ action: action === "accept" ? "accepted" : "declined" }),
            });
            const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
            if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Failed to update hosting request.");
          }
        } else if (context.contextTag === "event_chat") {
          if (action === "cancel") {
            const eventId = typeof context.metadata.event_id === "string" ? context.metadata.event_id : "";
            if (!eventId) throw new Error("Missing event id for cancellation.");
            const response = await fetch(`/api/events/${encodeURIComponent(eventId)}/join`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ action: "cancel_request" }),
            });
            const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
            if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Failed to cancel event request.");
          } else {
            const response = await fetch("/api/events/requests", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                requestId: context.sourceId,
                action,
              }),
            });
            const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
            if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Failed to update event request.");
          }
        } else if (context.contextTag === "activity") {
          const response = await fetch(`/api/activities/${encodeURIComponent(context.sourceId)}`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ action, ...(note?.trim() ? { note: note.trim() } : {}) }),
          });
          const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
          if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Failed to update activity.");
        } else if (context.contextTag === "teacher_booking") {
          // Before, Accept/Decline here only changed the screen: the booking stayed pending.
          const url =
            action === "cancel"
              ? `/api/teacher-bookings/${encodeURIComponent(context.sourceId)}/cancel`
              : `/api/teacher-bookings/${encodeURIComponent(context.sourceId)}/respond`;
          const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: action === "cancel" ? undefined : JSON.stringify({ action }),
          });
          const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
          if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Could not update the booking.");
        } else if (context.contextTag === "service_inquiry") {
          const endpoint =
            action === "decline"
              ? `/api/service-inquiries/${encodeURIComponent(context.sourceId)}/decline`
              : null;
          if (!endpoint) {
            throw new Error("Service inquiries do not support this action.");
          }
          const response = await fetch(endpoint, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });
          const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
          if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Failed to update service inquiry.");
        }

      const nextStatus: ThreadStatusTag = action === "accept" ? "accepted" : action === "decline" ? "declined" : "cancelled";
      const resolvedContextStatus: ThreadStatusTag =
        context.contextTag === "service_inquiry" && action === "accept" ? "info_shared" : nextStatus;
      const nowIso = new Date().toISOString();
      const activeThreadId = context.threadId || activeDbThreadId || activeMeta?.threadId || null;
      const nextContexts = collapseDuplicateThreadContexts(
        activeThreadContexts.map((item) =>
          item.id === context.id
            ? {
                ...item,
                statusTag: resolvedContextStatus,
                updatedAt: nowIso,
                metadata: {
                  ...item.metadata,
                  accepted_at: action === "accept" ? nowIso : item.metadata.accepted_at ?? null,
                },
              }
            : item
        )
      );
      const nextPrimaryContext = nextContexts.find((item) => isPendingLikeStatus(item.statusTag)) ?? nextContexts[0] ?? null;
      const nextHasAcceptedInteraction = nextContexts.some(
        (item) => isChatUnlockingContext(item)
      );
      const withNewStatus = (item: ThreadContextItem): ThreadContextItem => ({
        ...item,
        statusTag: resolvedContextStatus,
        updatedAt: nowIso,
        metadata: {
          ...item.metadata,
          accepted_at: action === "accept" ? nowIso : item.metadata.accepted_at ?? null,
        },
      });
      // Every copy of this request: its own thread, a merged sibling thread the chat shows, or the fallback.
      setThreadContextsByDbId((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const [key, list] of Object.entries(prev)) {
          if (!list.some((item) => item.id === context.id)) continue;
          next[key] = list.map((item) => (item.id === context.id ? withNewStatus(item) : item));
          changed = true;
        }
        if (activeThreadId && !changed) {
          next[activeThreadId] = (prev[activeThreadId] ?? []).map((item) => (item.id === context.id ? withNewStatus(item) : item));
        }
        return next;
      });
      setActiveFallbackContext((prev) => (prev && prev.id === context.id ? withNewStatus(prev) : prev));

        setActiveMeta((prev) =>
          prev
            ? {
                ...prev,
                contextTag: nextPrimaryContext?.contextTag ?? prev.contextTag,
                statusTag: nextPrimaryContext?.statusTag ?? prev.statusTag,
                hasAcceptedInteraction: nextHasAcceptedInteraction,
                isRelationshipPending: Boolean(
                  isPendingLikeStatus(nextPrimaryContext?.statusTag ?? "active") && !nextHasAcceptedInteraction
                ),
              }
            : prev
        );

        if (context.contextTag === "activity") {
          setActiveMessages((prev) =>
            prev.filter(
              (message) =>
                !(
                  message.contextTag === "activity" &&
                  asString(message.metadata?.activity_id) === context.sourceId
                )
            )
          );
        }

        setThreads((prev) =>
          prev.map((thread) => {
            if (thread.threadId !== activeThreadToken) return thread;
            const remainingPending = nextContexts.some((item) => isLivePendingContext(item));
            const primaryContext = nextContexts.find((item) => isPendingLikeStatus(item.statusTag)) ?? nextContexts[0] ?? null;
            return {
              ...thread,
              hasPendingRequest: remainingPending,
              statusTag:
                primaryContext?.statusTag ??
                (remainingPending ? "pending" : thread.statusTag === "pending" ? "active" : thread.statusTag),
              contextTag: primaryContext?.contextTag ?? thread.contextTag,
              metaLabel:
                remainingPending && primaryContext ? describeContextMeta(primaryContext) : thread.kind === "connection" || thread.kind === "direct" ? "" : thread.metaLabel,
              preview: deriveThreadPreviewFromState({
                thread,
                contexts: nextContexts,
                messages: activeMessages,
              }),
              updatedAt: nowIso,
              hasAcceptedInteraction: nextHasAcceptedInteraction,
              isRelationshipPending: remainingPending && !nextHasAcceptedInteraction,
            };
          })
        );

        // The screen already shows the new status: refresh counters and the chat (the server's
        // "accepted / declined / cancelled" line) behind the confirmation instead of before it.
        void refreshMessagingSummary();
        if (activeThreadToken) {
          void loadThreadByToken(activeThreadToken, meId, { keepNotice: true, background: true });
        }

        setThreadInfo(
          context.contextTag === "activity"
            ? action === "accept"
              ? "Activity accepted."
              : action === "decline"
              ? "Activity declined."
              : "Activity cancelled."
            : action === "accept"
            ? "Request accepted."
            : action === "decline"
            ? "Request declined."
            : "Request cancelled."
        );

      } catch (e: unknown) {
        setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to update request.");
      } finally {
        setRequestActionBusyId(null);
      }
    },
    [
      activeDbThreadId,
      activeMessages,
      activeMeta?.threadId,
      activeThreadContexts,
      activeThreadToken,
      loadThreadByToken,
      loadOwnTeacherInquiryBlocks,
      meId,
      refreshMessagingSummary,
      resolveAccessToken,
    ]
  );

  const refreshActiveInquiryThread = useCallback(async () => {
    if (!activeThreadToken || !meId) return;
    await loadThreadByToken(activeThreadToken, meId, { keepNotice: true, background: true });
  }, [activeThreadToken, loadThreadByToken, meId]);

  const acceptServiceInquiryShare = useCallback(
    async (payload: { selectedBlockIds: string[]; introNote: string | null }) => {
      if (!shareInquiryContext) return;
      setShareInquiryBusy(true);
      setShareInquiryError(null);
      setThreadError(null);
      setThreadInfo(null);
      try {
        const token = await resolveAccessToken();
        const response = await fetch(`/api/service-inquiries/${encodeURIComponent(shareInquiryContext.sourceId)}/accept`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
        const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
        if (!response.ok || !result?.ok) {
          throw new Error(result?.error ?? "Could not share the selected information.");
        }

        setShareInquiryContext(null);
        setShareInquiryBlocks([]);
        setThreadInfo("Information shared.");
        await refreshActiveInquiryThread();
      } catch (shareError) {
        setShareInquiryError(shareError instanceof Error ? toUserMessage(shareError.message) : "Could not share the selected information.");
      } finally {
        setShareInquiryBusy(false);
      }
    },
    [refreshActiveInquiryThread, resolveAccessToken, shareInquiryContext]
  );

  const convertServiceInquiryConversation = useCallback(async () => {
    const context =
      activeThreadContexts.find(
        (item) => item.contextTag === "service_inquiry" && item.statusTag === "inquiry_followup_pending"
      ) ?? null;
    if (!context) return;

    setRequestActionBusyId(`${context.id}:convert`);
    setThreadError(null);
    setThreadInfo(null);
    try {
      const token = await resolveAccessToken();
      const response = await fetch(`/api/service-inquiries/${encodeURIComponent(context.sourceId)}/convert`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) {
        throw new Error(result?.error ?? "Could not activate the conversation.");
      }
      setThreadInfo("Conversation activated.");
      await refreshActiveInquiryThread();
      await refreshMessagingSummary();
    } catch (convertError) {
      setThreadError(convertError instanceof Error ? toUserMessage(convertError.message) : "Could not activate the conversation.");
    } finally {
      setRequestActionBusyId(null);
    }
  }, [activeThreadContexts, refreshActiveInquiryThread, refreshMessagingSummary, resolveAccessToken]);

  const declineServiceInquiryConversation = useCallback(async () => {
    const context =
      activeThreadContexts.find(
        (item) =>
          item.contextTag === "service_inquiry" &&
          (item.statusTag === "info_shared" || item.statusTag === "inquiry_followup_pending")
      ) ?? null;
    if (!context) return;

    setRequestActionBusyId(`${context.id}:decline`);
    setThreadError(null);
    setThreadInfo(null);
    try {
      const token = await resolveAccessToken();
      const response = await fetch(`/api/service-inquiries/${encodeURIComponent(context.sourceId)}/decline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) {
        throw new Error(result?.error ?? "Could not decline this inquiry.");
      }
      setThreadInfo("Service inquiry declined.");
      const nowIso = new Date().toISOString();
      const nextContexts = collapseDuplicateThreadContexts(
        activeThreadContexts.map((item) =>
          item.id === context.id
            ? {
                ...item,
                statusTag: "declined",
                updatedAt: nowIso,
                metadata: {
                  ...item.metadata,
                  declined_at: nowIso,
                },
              }
            : item
        )
      );
      const nextPrimaryContext = nextContexts.find((item) => isPendingLikeStatus(item.statusTag)) ?? nextContexts[0] ?? null;
      const nextHasAcceptedInteraction = nextContexts.some(
        (item) => isChatUnlockingContext(item)
      );
      const activeThreadId = context.threadId || activeDbThreadId || activeMeta?.threadId || null;
      if (activeThreadId) {
        setThreadContextsByDbId((prev) => ({ ...prev, [activeThreadId]: nextContexts }));
      }
      setActiveMeta((prev) =>
        prev
          ? {
              ...prev,
              contextTag: nextPrimaryContext?.contextTag ?? prev.contextTag,
              statusTag: nextPrimaryContext?.statusTag ?? "declined",
              hasAcceptedInteraction: nextHasAcceptedInteraction,
              isRelationshipPending: Boolean(
                isPendingLikeStatus(nextPrimaryContext?.statusTag ?? "active") && !nextHasAcceptedInteraction
              ),
            }
          : prev
      );
      setThreads((prev) =>
        prev.map((thread) =>
          thread.threadId === activeThreadToken
            ? {
                ...thread,
                hasPendingRequest: nextContexts.some((item) => isLivePendingContext(item)),
                statusTag: nextPrimaryContext?.statusTag ?? "declined",
                hasAcceptedInteraction: nextHasAcceptedInteraction,
              }
            : thread
        )
      );
      await Promise.allSettled([refreshActiveInquiryThread(), refreshMessagingSummary()]);
    } catch (declineError) {
      setThreadError(declineError instanceof Error ? toUserMessage(declineError.message) : "Could not decline this inquiry.");
    } finally {
      setRequestActionBusyId(null);
    }
  }, [activeDbThreadId, activeMeta?.threadId, activeThreadContexts, activeThreadToken, refreshActiveInquiryThread, refreshMessagingSummary, resolveAccessToken]);

  const pendingActionsForContext = useCallback(
    (context: ThreadContextItem): Array<{ key: "accept" | "decline" | "cancel"; label: string }> => {
      if (!meId) return [];
      const isRequester = context.requesterId === meId;
      const isRecipient = context.recipientId === meId;
      if (isRequester) {
        if (context.contextTag === "activity" && contextSupportsCancel(context.contextTag, context.metadata)) {
          return [
            { key: "edit" as never, label: "Update" },
            { key: "cancel", label: "Cancel" },
          ];
        }
        if (contextSupportsCancel(context.contextTag, context.metadata)) {
          return [{ key: "cancel", label: "Cancel request" }];
        }
        return [];
      }
      if (isRecipient) {
        if (context.contextTag === "service_inquiry") {
          return [
            { key: "accept", label: "Accept & share" },
            { key: "decline", label: "Decline" },
          ];
        }
        return [
          { key: "accept", label: "Accept" },
          { key: "decline", label: "Decline" },
        ];
      }
      return [];
    },
    [meId]
  );

  const openConnectRequestFromThread = useCallback(() => {
    if (!activeMeta?.otherUserId) return;

    const connectContextRaw =
      asString(activePrimaryContext?.metadata.connect_context) ||
      (activeMeta.tripId || activeMeta.kind === "trip" ? "traveller" : "member");
    const connectContext = connectContextRaw === "traveller" || connectContextRaw === "trip" ? "traveller" : "member";
    const tripIdFromContext = asString(activePrimaryContext?.metadata.trip_id) || activeMeta.tripId || null;

    setThreadError(null);
    setThreadInfo(null);
    setConnectRequestModal({
      open: true,
      targetUserId: activeMeta.otherUserId,
      targetName: activeMeta.title || "Member",
      targetPhotoUrl: activeMeta.avatarUrl ?? null,
      connectContext,
      tripId: connectContext === "traveller" ? tripIdFromContext : null,
    });
  }, [
    activeMeta?.avatarUrl,
    activeMeta?.kind,
    activeMeta?.otherUserId,
    activeMeta?.title,
    activeMeta?.tripId,
    activePrimaryContext?.metadata.connect_context,
    activePrimaryContext?.metadata.trip_id,
  ]);

  const activateConversationFromThread = useCallback(async () => {
    if (!activeMeta?.threadId) return;

    // Check monthly quota before attempting activation
    if (messagingSummary && messagingSummary.monthlyUsed >= messagingSummary.monthlyLimit) {
      setThreadError(`Monthly activation limit reached (${messagingSummary.monthlyUsed}/${messagingSummary.monthlyLimit}). Please wait until next month or archive inactive conversations.`);
      return;
    }

    // Check concurrent active limit
    if (messagingSummary && messagingSummary.activeCount >= messagingSummary.activeLimit) {
      setThreadError(`Active conversation limit reached (${messagingSummary.activeCount}/${messagingSummary.activeLimit}). Please archive one conversation first.`);
      setArchiveToContinueOpen(true);
      return;
    }

    setChatFooterBusy("activate");
    setThreadError(null);
    setThreadInfo(null);

    try {
      const nowIso = new Date().toISOString();
      const rpc = await supabase.rpc("cx_set_thread_messaging_state", {
        p_thread_id: activeMeta.threadId,
        p_next_state: "active",
      });
      if (rpc.error) throw rpc.error;

      const payload = asRecord(rpc.data);
      const returnedCycleStart = asString(payload.cycleStart) || messagingSummary?.cycleStart || null;
      const returnedCycleEnd = asString(payload.cycleEnd) || messagingSummary?.cycleEnd || null;
      const returnedActivationStart =
        asString(payload.activationStart) || asString(payload.activationCycleStart) || nowIso;
      const returnedActivationEnd =
        asString(payload.activationEnd) || asString(payload.activationCycleEnd) || addOneMonthIso(returnedActivationStart);

      setMessagingSummary((prev) => ({
        plan: asString(payload.plan) === "premium" ? "premium" : prev?.plan ?? "free",
        activeCount: Number(payload.activeCount) || 0,
        activeLimit: Number(payload.activeLimit) || prev?.activeLimit || 10,
        monthlyUsed: Number(payload.monthlyUsed) || 0,
        monthlyLimit: Number(payload.monthlyLimit) || prev?.monthlyLimit || 10,
        pendingCount: prev?.pendingCount ?? 0,
        cycleStart: returnedCycleStart,
        cycleEnd: returnedCycleEnd,
      }));
      if (activeThreadToken) {
        setOptimisticActivatedByThread((prev) => ({
          ...prev,
          [activeThreadToken]: {
            activatedAt: returnedActivationStart,
            activationEnd: returnedActivationEnd,
          },
        }));
        setArchivedThreads((prev) => {
          if (!prev[activeThreadToken]) return prev;
          const next = { ...prev };
          delete next[activeThreadToken];
          return next;
        });
        setThreads((prev) =>
          prev.map((thread) =>
            thread.threadId === activeThreadToken
              ? {
                  ...thread,
                  messagingState: "active",
                  activatedAt: returnedActivationStart,
                  activationCycleStart: returnedActivationStart,
                  activationCycleEnd: returnedActivationEnd,
                }
              : thread
          )
        );
      }
      setActiveMeta((prev) =>
        prev
          ? {
              ...prev,
              messagingState: "active",
              activatedAt: returnedActivationStart,
              activationCycleStart: returnedActivationStart,
              activationCycleEnd: returnedActivationEnd,
            }
          : prev
      );
      if (activeThreadToken && meId) {
        void loadThreadByToken(activeThreadToken, meId, { keepNotice: true, background: true });
      }
      setThreadInfo("Conversation activated.");
      window.setTimeout(() => composerTextareaRef.current?.focus(), 20);
    } catch (activationError) {
      const message = activationError instanceof Error ? activationError.message : "Could not activate the conversation.";
      if (
        message.toLowerCase().includes("monthly_activation_limit_reached") ||
        message.toLowerCase().includes("monthly activation") ||
        message.toLowerCase().includes("concurrent_active_limit_reached") ||
        message.toLowerCase().includes("concurrent active")
      ) {
        await refreshMessagingSummary();
        if (
          message.toLowerCase().includes("concurrent_active_limit_reached") ||
          message.toLowerCase().includes("concurrent active")
        ) {
          setArchiveToContinueOpen(true);
        }
        setThreadError(message);
      } else if (
        message.toLowerCase().includes("thread_not_accepted") &&
        activeMeta?.connectionId
      ) {
        // This thread has no accepted unlock context (e.g. cancelled hosting request).
        // Navigate to the connection thread and auto-activate it there.
        const connToken = `conn:${activeMeta.connectionId}`;
        setPendingAutoActivateToken(connToken);
        router.push(`/messages?thread=${encodeURIComponent(connToken)}`);
      } else {
        setThreadError(message);
      }
    } finally {
      setChatFooterBusy(null);
    }
  }, [activeMeta?.connectionId, activeMeta?.threadId, activeThreadToken, loadThreadByToken, meId, messagingSummary?.cycleEnd, messagingSummary?.cycleStart, refreshMessagingSummary, router]);

  const sendFirstMessageRequest = useCallback(async (body: string) => {
    if (!activeMeta?.otherUserId || !body.trim()) return;
    setChatFooterBusy("activate");
    setThreadError(null);
    try {
      // Activate the conversation (consumes 1 monthly slot) then send the message
      // The thread will appear in recipient's Requests tab until they reply/accept
      if (!activeMeta.threadId) throw new Error("Thread not found.");
      const rpc = await supabase.rpc("cx_set_thread_messaging_state", {
        p_thread_id: activeMeta.threadId,
        p_next_state: "active",
      });
      if (rpc.error) throw rpc.error;
      const payload = asRecord(rpc.data);
      const returnedCycleStart = asString(payload.cycleStart) || messagingSummary?.cycleStart || null;
      const returnedCycleEnd = asString(payload.cycleEnd) || messagingSummary?.cycleEnd || null;
      const returnedActivationStart = asString(payload.activationStart) || asString(payload.activationCycleStart) || new Date().toISOString();
      const returnedActivationEnd = asString(payload.activationEnd) || asString(payload.activationCycleEnd) || addOneMonthIso(returnedActivationStart);
      setMessagingSummary((prev) => ({
        plan: asString(payload.plan) === "premium" ? "premium" : prev?.plan ?? "free",
        activeCount: Number(payload.activeCount) || 0,
        activeLimit: Number(payload.activeLimit) || prev?.activeLimit || 10,
        monthlyUsed: Number(payload.monthlyUsed) || 0,
        monthlyLimit: Number(payload.monthlyLimit) || prev?.monthlyLimit || 10,
        pendingCount: prev?.pendingCount ?? 0,
        cycleStart: returnedCycleStart,
        cycleEnd: returnedCycleEnd,
      }));
      if (activeThreadToken) {
        setOptimisticActivatedByThread((prev) => ({ ...prev, [activeThreadToken]: { activatedAt: returnedActivationStart, activationEnd: returnedActivationEnd } }));
        setActiveMeta((prev) => prev ? { ...prev, messagingState: "active", activatedAt: returnedActivationStart, activationCycleStart: returnedActivationStart, activationCycleEnd: returnedActivationEnd } : prev);
      }
      // Now send the first message
      const msgRpc = await supabase.rpc("cx_send_inbox_message", {
        p_thread_id: activeMeta.threadId,
        p_connection_id: activeMeta.connectionId ?? null,
        p_body: body.trim(),
      });
      if (msgRpc.error) throw msgRpc.error;
      setFirstMessageBody("");
      setShowFirstMessageModal(false);
      if (activeThreadToken && meId) void loadThreadByToken(activeThreadToken, meId, { keepNotice: true, background: true });
    } catch (err) {
      setThreadError(err instanceof Error ? toUserMessage(err.message) : "Failed to send message.");
    } finally {
      setChatFooterBusy(null);
    }
  }, [activeMeta, activeThreadToken, loadThreadByToken, meId, messagingSummary?.cycleEnd, messagingSummary?.cycleStart]);

  useEffect(() => {
    if (!pendingAutoActivateToken || activeThreadToken !== pendingAutoActivateToken) return;
    setPendingAutoActivateToken(null);
    void activateConversationFromThread();
  }, [activateConversationFromThread, activeThreadToken, pendingAutoActivateToken]);

  const blockConnection = useCallback(async () => {
    if (!activeMeta?.connectionId) return;

    setBlockBusy(true);
    setThreadError(null);
    try {
      const accessToken = await resolveAccessToken();

      const response = await fetch("/api/connections/action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          connId: activeMeta.connectionId,
          action: "block",
          reason: blockReason,
          note: blockNote.trim() || "User blocked from inbox quick action",
        }),
      });

      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) {
        throw new Error(result?.error || "Failed to block connection");
      }

      if (activeThreadToken) {
        await upsertThreadPrefs(activeDbThreadId, { archived_at: new Date().toISOString() });
        setArchivedThreads((prev) => ({ ...prev, [activeThreadToken]: true }));
      }
      setBlockOpen(false);
      setBlockReason("Safety concern");
      setBlockNote("");
      setThreadInfo("Member blocked. Conversation archived.");
      setReloadTick((v) => v + 1);
    } catch (e: unknown) {
      setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to block member.");
    } finally {
      setBlockBusy(false);
    }
  }, [activeDbThreadId, activeMeta?.connectionId, activeThreadToken, blockNote, blockReason, resolveAccessToken, upsertThreadPrefs]);

  const updateGroupChatMode = useCallback(
    async (nextMode: GroupChatMode) => {
      if (!activeCurrentGroup?.id || !activeCurrentGroup.isHost) return;
      setGroupSettingsBusy(true);
      setThreadError(null);
      setThreadInfo(null);
      try {
        const updateRes = await supabase
          .from("groups")
          .update({ chat_mode: nextMode })
          .eq("id", activeCurrentGroup.id)
          .eq("host_user_id", meId)
          .select("id,host_user_id,title,description,chat_mode,city,country,cover_url,cover_status,max_members,invite_token,status,created_at,updated_at")
          .maybeSingle();
        if (updateRes.error) throw updateRes.error;
        const updatedGroup = mapGroupRows(updateRes.data ? [updateRes.data] : [])[0] ?? null;
        if (!updatedGroup) throw new Error("Failed to update group chat mode.");
        const isHost = updatedGroup.hostUserId === meId;
        const canPost = isHost || updatedGroup.chatMode === "discussion";
        const nextGroup: ActiveGroupThreadRecord = { ...updatedGroup, isHost };
        setActiveCurrentGroup(nextGroup);
        setActiveMeta((prev) =>
          prev && prev.kind === "group"
            ? {
                ...prev,
                avatarUrl: updatedGroup.coverUrl,
                groupChatMode: updatedGroup.chatMode,
                canPostToGroupThread: canPost,
                isGroupHost: isHost,
              }
            : prev
        );
        setThreads((prev) =>
          prev.map((thread) =>
            thread.groupId === updatedGroup.id
              ? {
                  ...thread,
                  avatarUrl: updatedGroup.coverUrl,
                  preview: thread.preview || updatedGroup.description || [updatedGroup.city ?? "", updatedGroup.country ?? ""].filter(Boolean).join(", ") || "No messages yet.",
                }
              : thread
          )
        );
        setThreadInfo(
          nextMode === "discussion"
            ? "Group chat now allows members to write."
            : "Group chat switched to organisers-only broadcast."
        );
      } catch (error) {
        setThreadError(error instanceof Error ? toUserMessage(error.message) : "Failed to update group chat settings.");
      } finally {
        setGroupSettingsBusy(false);
      }
    },
    [activeCurrentGroup, meId]
  );

  const openGroupExitModal = useCallback(async (override?: { id: string; title: string; isHost: boolean }) => {
    const target = override ?? (activeCurrentGroup ? { id: activeCurrentGroup.id, title: activeCurrentGroup.title, isHost: activeCurrentGroup.isHost } : null);
    if (!target) return;
    setGroupExitTarget(target);
    setGroupExitModalOpen(true);
    setGroupExitStep("choose");
    setGroupExitTransferTo(null);
    setGroupExitError(null);
    setGroupExitMembers([]);
    setGroupExitMemberQuery("");
    if (target.isHost) {
      setGroupExitMembersLoading(true);
      try {
        const memberRes = await supabase
          .from("group_members")
          .select("user_id")
          .eq("group_id", target.id)
          .neq("user_id", meId ?? "")
          .limit(50);
        const memberIds = ((memberRes.data ?? []) as Array<Record<string, unknown>>).map((r) => asString(r.user_id)).filter(Boolean);
        if (memberIds.length > 0) {
          const profilesRes = await supabase.from("profiles").select("user_id,display_name,avatar_url,city,country").in("user_id", memberIds);
          const members = ((profilesRes.data ?? []) as Array<Record<string, unknown>>).flatMap((row) => {
            const userId = asString(row.user_id);
            if (!userId) return [];
            return [{ userId, displayName: asString(row.display_name) || "Member", avatarUrl: asString(row.avatar_url) || null, city: asString(row.city), country: asString(row.country) } satisfies SidebarProfilePreview];
          });
          setGroupExitMembers(members);
        }
      } catch { /* non-fatal */ }
      finally { setGroupExitMembersLoading(false); }
    }
  }, [activeCurrentGroup, meId]);

  const submitGroupTransfer = useCallback(async () => {
    const target = groupExitTarget ?? (activeCurrentGroup ? { id: activeCurrentGroup.id } : null);
    if (!target?.id || !groupExitTransferTo) return;
    setGroupExitBusy(true);
    setGroupExitError(null);
    try {
      const token = await resolveAccessToken();
      const res = await fetch(`/api/groups/${target.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ transferTo: groupExitTransferTo, leaveAfterTransfer: true }),
      });
      const result = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !result?.ok) throw new Error(result?.error || "Transfer failed.");
      setGroupExitModalOpen(false);
      setActiveThreadToken(null);
      setReloadTick((v) => v + 1);
      setThreadInfo("Ownership transferred. You have left the group.");
    } catch (e) {
      setGroupExitError(e instanceof Error ? toUserMessage(e.message) : "Transfer failed.");
    } finally {
      setGroupExitBusy(false);
    }
  }, [activeCurrentGroup?.id, groupExitTransferTo, resolveAccessToken]);

  const submitDeleteGroup = useCallback(async () => {
    const target = groupExitTarget ?? (activeCurrentGroup ? { id: activeCurrentGroup.id } : null);
    if (!target?.id) return;
    setGroupExitBusy(true);
    setGroupExitError(null);
    try {
      const token = await resolveAccessToken();
      const res = await fetch(`/api/groups/${target.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const result = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !result?.ok) throw new Error(result?.error || "Delete failed.");
      setGroupExitModalOpen(false);
      setActiveThreadToken(null);
      setReloadTick((v) => v + 1);
      setThreadInfo("Group deleted.");
    } catch (e) {
      setGroupExitError(e instanceof Error ? toUserMessage(e.message) : "Delete failed.");
    } finally {
      setGroupExitBusy(false);
    }
  }, [activeCurrentGroup?.id, resolveAccessToken]);

  const submitLeaveGroup = useCallback(async () => {
    const target = groupExitTarget ?? (activeCurrentGroup ? { id: activeCurrentGroup.id } : null);
    if (!target?.id) return;
    setGroupExitBusy(true);
    setGroupExitError(null);
    try {
      const token = await resolveAccessToken();
      const res = await fetch(`/api/groups/${target.id}/leave`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const result = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !result?.ok) throw new Error(result?.error || "Leave failed.");
      setGroupExitModalOpen(false);
      setActiveThreadToken(null);
      setReloadTick((v) => v + 1);
      setThreadInfo("You left the group.");
    } catch (e) {
      setGroupExitError(e instanceof Error ? toUserMessage(e.message) : "Leave failed.");
    } finally {
      setGroupExitBusy(false);
    }
  }, [activeCurrentGroup?.id, resolveAccessToken]);

  const submitEventArchiveOnly = useCallback(async () => {
    if (!eventArchiveTarget) return;
    setEventArchiveBusy(true);
    setEventArchiveError(null);
    try {
      await archiveThread(eventArchiveTarget.threadToken, eventArchiveTarget.dbThreadId);
      setEventArchiveModalOpen(false);
    } catch (e) {
      setEventArchiveError(e instanceof Error ? toUserMessage(e.message) : "Failed to archive.");
    } finally {
      setEventArchiveBusy(false);
    }
  }, [archiveThread, eventArchiveTarget]);

  const submitCancelEvent = useCallback(async () => {
    if (!eventArchiveTarget?.eventId) return;
    setEventArchiveBusy(true);
    setEventArchiveError(null);
    try {
      const token = await resolveAccessToken();
      const res = await fetch(`/api/events/${eventArchiveTarget.eventId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status: "cancelled" }),
      });
      const result = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !result?.ok) throw new Error(result?.error || "Cancel failed.");
      await archiveThread(eventArchiveTarget.threadToken, eventArchiveTarget.dbThreadId);
      setEventArchiveModalOpen(false);
      setReloadTick((v) => v + 1);
      setThreadInfo("Event cancelled.");
    } catch (e) {
      setEventArchiveError(e instanceof Error ? toUserMessage(e.message) : "Cancel failed.");
    } finally {
      setEventArchiveBusy(false);
    }
  }, [archiveThread, eventArchiveTarget, resolveAccessToken]);

  const saveEventSidebarSettings = useCallback(async () => {
    if (!activeCurrentEvent || activeCurrentEvent.hostUserId !== meId) return;

    const parsedCapacity = Number.parseInt(eventSettingsDraft.capacity, 10);
    const nextCapacity = eventSettingsDraft.hasCapacity ? parsedCapacity : null;

    if (eventSettingsDraft.hasCapacity && (!Number.isFinite(parsedCapacity) || parsedCapacity < 1 || parsedCapacity > 2000)) {
      setThreadError("Set a valid attendee limit between 1 and 2000.");
      return;
    }

    setEventSettingsBusy(true);
    setThreadError(null);
    setThreadInfo(null);
    try {
      const accessToken = await resolveAccessToken();
      const response = await fetch(`/api/events/${activeCurrentEvent.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          title: activeCurrentEvent.title,
          description: activeCurrentEvent.description ?? "",
          eventType: activeCurrentEvent.eventType,
          styles: activeCurrentEvent.styles,
          eventAccessType: activeCurrentEvent.accessType,
          chatMode: activeCurrentEvent.chatMode,
          city: activeCurrentEvent.city,
          country: activeCurrentEvent.country,
          venueName: activeCurrentEvent.venueName ?? "",
          venueAddress: activeCurrentEvent.venueAddress ?? "",
          startsAt: activeCurrentEvent.startsAt,
          endsAt: activeCurrentEvent.endsAt,
          capacity: eventSettingsDraft.hasCapacity ? nextCapacity : null,
          coverUrl: activeCurrentEvent.coverUrl ?? "",
          links: activeCurrentEvent.links,
          status: activeCurrentEvent.status,
          settings: {
            showGuestList: eventSettingsDraft.showGuestList,
            guestsCanInvite: eventSettingsDraft.guestsCanInvite,
            approveMessages: activeCurrentEvent.approveMessages,
          },
        }),
      });

      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) {
        throw new Error(result?.error || "Failed to update event settings.");
      }

      setActiveCurrentEvent((prev) =>
        prev && prev.id === activeCurrentEvent.id
          ? {
              ...prev,
              capacity: eventSettingsDraft.hasCapacity ? nextCapacity : null,
              showGuestList: eventSettingsDraft.showGuestList,
              guestsCanInvite: eventSettingsDraft.guestsCanInvite,
            }
          : prev
      );
      setThreadInfo("Event settings updated.");
    } catch (error) {
      setThreadError(error instanceof Error ? toUserMessage(error.message) : "Failed to update event settings.");
    } finally {
      setEventSettingsBusy(false);
    }
  }, [activeCurrentEvent, eventSettingsDraft, meId, resolveAccessToken]);

  const activeIsArchived = Boolean(activeMeta?.messagingState === "archived" || (activeThreadToken && archivedThreads[activeThreadToken]));
  const activeIsPinned = Boolean(activeThreadToken && pinnedThreads[activeThreadToken]);
  const activeMuteUntil = activeThreadToken ? mutedUntilByThread[activeThreadToken] : undefined;
  const activeIsMuted = Boolean(activeMuteUntil && toTime(activeMuteUntil) > clockMs);
  const activeMuteRemaining = activeIsMuted ? (isPermanentMute(activeMuteUntil) ? "Forever" : formatRemaining(toTime(activeMuteUntil) - clockMs)) : "";
  const monthlyActivationRemaining = useMemo(() => {
    if (!messagingSummary) return null;
    return Math.max(0, messagingSummary.monthlyLimit - messagingSummary.monthlyUsed);
  }, [messagingSummary]);
  const activeMessagingState: MessagingState = normalizeMessagingState(activeMeta?.messagingState, activeIsArchived ? "archived" : "inactive");
  const optimisticActivation = activeThreadToken ? optimisticActivatedByThread[activeThreadToken] ?? null : null;
  const chatActivationRecorded = Boolean(
    activeMeta?.activatedAt || activeMeta?.activationCycleStart || activeMeta?.activationCycleEnd || optimisticActivation?.activatedAt
  );
  const optimisticActivationLive = Boolean(
    optimisticActivation &&
      (!optimisticActivation.activationEnd || toTime(optimisticActivation.activationEnd) > clockMs)
  );
  const activationWindowLive = Boolean(
    optimisticActivationLive ||
      (chatActivationRecorded && (!activeMeta?.activationCycleEnd || toTime(activeMeta.activationCycleEnd) > clockMs))
  );
  const effectiveMessagingState: MessagingState =
    activeMessagingState === "archived" ? "archived" : optimisticActivationLive ? "active" : activeMessagingState;
  // Request-linked entitlement (granted on activity/trip acceptance — no credit needed)
  const entitlementActive = Boolean(
    activeThreadEntitlement &&
      activeThreadEntitlement.effectiveStatus === "active" &&
      toTime(activeThreadEntitlement.expiresAt) > clockMs
  );
  // Also activate chat when an accepted/completed activity context exists in this thread
  // (e.g. Practice completed — even if the entitlement RPC hasn't reflected the merge yet)
  // Only "completed" activities keep chat open via this path.
  // "accepted"/"active" activities rely on the request-linked entitlement system (cx_upsert_request_chat_entitlement).
  const hasCompletedActivityContext = acceptedInteractionContexts.some(
    (ctx) => ctx.contextTag === "activity" && ctx.statusTag === "completed"
  );
  // Answered requests (info shared, booking/hosting/trip/activity accepted) and accepted connections chat
  // for free: no "Send first message / Uses 1 activation" step (the database allows it too).
  const answeredRequestOpen = acceptedInteractionContexts.length > 0 && !interactionBlocked;
  const chatActivated =
    !activeIsArchived && (
      entitlementActive ||
      hasCompletedActivityContext ||
      answeredRequestOpen ||
      (effectiveMessagingState === "active" &&
        (optimisticActivationLive || (chatActivationRecorded ? activationWindowLive : hasHistoricalFreeText)))
    );
  const activeActivationEnd = useMemo(() => {
    const explicit = optimisticActivation?.activationEnd
      || activeMeta?.activationCycleEnd
      || (entitlementActive ? (activeThreadEntitlement?.expiresAt ?? null) : null)
      || null;
    if (explicit) return explicit;
    // Legacy threads: no cycle recorded — derive end from activatedAt or last message + 30 days
    if (chatActivated) {
      const anchor = activeMeta?.activatedAt
        || activeMessages[activeMessages.length - 1]?.createdAt
        || null;
      if (anchor) return new Date(toTime(anchor) + 30 * 24 * 60 * 60 * 1000).toISOString();
    }
    return null;
  }, [
    optimisticActivation?.activationEnd,
    activeMeta?.activationCycleEnd,
    activeMeta?.activatedAt,
    entitlementActive,
    activeThreadEntitlement?.expiresAt,
    chatActivated,
    activeMessages,
  ]);
  const activeActivationStart =
    optimisticActivation?.activatedAt || activeMeta?.activationCycleStart || activeMeta?.activatedAt || (entitlementActive ? (activeThreadEntitlement?.opensAt ?? null) : null) || null;
  const activeConversationDaysLeft = useMemo(() => {
    if (!activeActivationEnd) return null;
    const endMs = toTime(activeActivationEnd);
    if (!endMs) return null;
    return Math.max(0, Math.ceil((endMs - clockMs) / DAY_MS));
  }, [activeActivationEnd, clockMs]);
  const activeConversationFooterText = useMemo(() => {
    if (!chatActivated || EARLY_ACCESS_ENABLED) return "";
    const daysLeft = activeConversationDaysLeft !== null ? formatDaysLeft(activeConversationDaysLeft).replace(/\.$/, "") : "";
    const activationRange = activeActivationStart
      ? activeActivationEnd
        ? `Active ${formatDateShort(activeActivationStart)} – ${formatDateShort(activeActivationEnd)}`
        : `Active ${formatDateShort(activeActivationStart)}`
      : activeActivationEnd
      ? `Active until ${formatDateShort(activeActivationEnd)}`
      : "Chat active";
    if (activeActivationEnd) {
      return daysLeft ? `${activationRange} • ${daysLeft}` : activationRange;
    }
    return daysLeft ? `${activationRange} • ${daysLeft}` : activationRange;
  }, [activeActivationEnd, activeActivationStart, activeConversationDaysLeft, chatActivated]);
  const hasUnlockedChatHistory = useMemo(
    () =>
      acceptedInteractionContexts.length > 0 ||
      otherParticipantHasWritten ||
      ((activePrimaryContext?.contextTag ?? activeMeta?.contextTag ?? "regular_chat") === "regular_chat" && hasHistoricalFreeText),
    [acceptedInteractionContexts.length, activeMeta?.contextTag, activePrimaryContext?.contextTag, hasHistoricalFreeText, otherParticipantHasWritten]
  );
  const interactionStatus = useMemo<InteractionStatus>(() => {
    if (hasUnlockedChatHistory) return "accepted";
    if (activeMeta?.connectionId) return "accepted";
    if (
      activePendingContext &&
      activePendingContext.contextTag !== "service_inquiry" &&
      activePendingContext.contextTag !== "activity"
    )
      return "pending";
    return "none";
  }, [activeMeta?.connectionId, activePendingContext, hasUnlockedChatHistory]);
  const requestLimitReached = Boolean(
    requestQuotaSummary && requestQuotaSummary.remaining !== null && requestQuotaSummary.remaining <= 0
  );
  const needsConversationActivation = Boolean(
    activeMeta &&
      !serviceInquiryOwnFlowState &&
      interactionStatus === "accepted" &&
      acceptedInteractionContexts.every(
        (context) => context.contextTag !== "trip_join_request" && context.contextTag !== "hosting_request"
      ) &&
      !chatActivated &&
      activeMeta.threadId &&
      // Allow activation for connection-only threads even if flagged blocked
      (!interactionBlocked ||
        (acceptedInteractionContexts.length > 0 &&
          acceptedInteractionContexts.every((ctx) => ctx.contextTag === "connection_request")))
  );
  const activationRequiredToStart = Boolean(needsConversationActivation && !activationWindowLive);
  const concurrentLimitReachedForStart = Boolean(
    messagingSummary && needsConversationActivation && messagingSummary.activeCount >= messagingSummary.activeLimit
  );
  const monthlyLimitReachedForStart = Boolean(
    messagingSummary && activationRequiredToStart && monthlyActivationRemaining !== null && monthlyActivationRemaining <= 0
  );
  // Legacy thread: chatActivated only via hasHistoricalFreeText with no formal cycle end and window expired
  const legacyActivationExpired = Boolean(
    chatActivated &&
      !entitlementActive &&
      !hasCompletedActivityContext &&
      !activeMeta?.activationCycleEnd &&
      !optimisticActivationLive &&
      activeConversationDaysLeft === 0
  );
  const chatFooterCtaState = useMemo<ChatFooterCtaState | null>(() => {
    if (!activeMeta || serviceInquiryOwnFlowState) return null;
    if (activeMeta.kind === "event" || activeMeta.kind === "group") return null;
    // For connection-only accepted threads (no activity/trip/hosting), always show
    // "Start conversation" — a mutually connected user should never see a dead locked input.
    const hasOnlyConnectionAcceptance =
      acceptedInteractionContexts.length > 0 &&
      acceptedInteractionContexts.every((ctx) => ctx.contextTag === "connection_request");
    if (
      (interactionStatus === "accepted" || hasOnlyConnectionAcceptance) &&
      !chatActivated &&
      !hasHistoricalFreeText &&
      activeMeta.threadId &&
      acceptedInteractionContexts.every(
        (context) => context.contextTag !== "trip_join_request" && context.contextTag !== "hosting_request"
      )
    ) {
      return "start_conversation";
    }
    if (interactionBlocked) return null;
    // An answered request already opened this chat: just the message box, no activation step.
    if (acceptedInteractionContexts.length > 0) return null;
    // No accepted connection (pending request or none at all) → first message request flow
    if ((interactionStatus === "pending" || interactionStatus === "none") && activeMeta.otherUserId) return "first_message_request";
    return null;
  }, [acceptedInteractionContexts, activeMeta, chatActivated, hasHistoricalFreeText, interactionBlocked, interactionStatus, legacyActivationExpired, serviceInquiryOwnFlowState]);
  const composerLockReason = useMemo(() => {
    if (!activeMeta) return null;
    if (interactionBlocked) {
      // Don't lock the input for connection-only accepted threads — the CTA handles it
      const hasOnlyConnectionAcceptance =
        acceptedInteractionContexts.length > 0 &&
        acceptedInteractionContexts.every((ctx) => ctx.contextTag === "connection_request");
      if (!hasOnlyConnectionAcceptance) return "Messaging is disabled for this thread.";
    }
    if (activeMeta.kind === "group") {
      return activeMeta.canPostToGroupThread === false ? "Only organisers can post in this group thread." : null;
    }
    if (activeMeta.kind === "event" && activeMeta.canPostToEventThread === false) {
      return activeMeta.eventChatMode === "broadcast"
        ? "Only organisers can post in this event thread."
        : "You need to be a member of this event to post.";
    }
    if (activeMeta.kind === "event" && activeMeta.canPostToEventThread) {
      return null;
    }
    if (acceptedInteractionContexts.length > 0) {
      if (
        acceptedInteractionContexts.some(
          (context) => context.contextTag === "trip_join_request" || context.contextTag === "hosting_request"
        )
      ) {
        return null;
      }
      return activeMeta.threadId && !chatActivated && !hasHistoricalFreeText
        ? "Start conversation to activate chat."
        : null;
    }
    // If the primary context on this thread is a teacher_booking, use the booking-specific
    // placeholder regardless of any older service_inquiry state on the same thread.
    if ((activePrimaryContext?.contextTag ?? activeMeta.contextTag) === "teacher_booking") {
      if (chatActivated || otherParticipantHasWritten) return null;
      const viewerIsRecipient = activePrimaryContext?.recipientId === meId;
      return viewerIsRecipient
        ? "Accept or decline the private class request below."
        : "Chat opens once the teacher accepts";
    }
    if (serviceInquiryOwnFlowState) {
      if (serviceInquiryOwnFlowState === "followup_available") {
        return null;
      }
      if (serviceInquiryOwnFlowState === "followup_pending") {
        return viewerIsServiceInquiryRecipient
          ? "Accept the conversation to open normal chat."
          : "Waiting for the teacher to accept";
      }
      return viewerIsServiceInquiryRecipient
        ? "Review the inquiry and choose what information to share."
        : "Chat opens once the teacher replies";
    }
    if (
      (activePrimaryContext?.contextTag ?? activeMeta.contextTag ?? "regular_chat") === "regular_chat" &&
      hasHistoricalFreeText
    ) {
      // Early access: sending re-opens the chat for free, so just let them type.
      return activeMeta.threadId && !chatActivated && !EARLY_ACCESS_ENABLED
        ? "Start conversation to reactivate chat."
        : null;
    }

    const context = activePendingContext ?? activePrimaryContext;
    const contextTag = context?.contextTag ?? activeMeta.contextTag ?? "regular_chat";
    const statusTag = context?.statusTag ?? activeMeta.statusTag ?? "active";
    if (statusTag === "pending") {
      if (contextTag === "service_inquiry") {
        return viewerIsServiceInquiryRecipient
          ? "Review the inquiry and choose what information to share."
          : "Chat opens once the teacher replies";
      }
      if (contextTag === "teacher_booking") {
        if (chatActivated || otherParticipantHasWritten) return null;
        const viewerIsRecipient = context?.recipientId === meId;
        return viewerIsRecipient
          ? "Accept or decline the private class request below."
          : "Chat opens once the teacher accepts";
      }
      if (contextTag === "connection_request") {
        return otherParticipantHasWritten ? null : "Messaging unlocks once this connection request is accepted.";
      }
      if (contextTag === "trip_join_request") return "Messaging unlocks after the trip request is accepted.";
      if (contextTag === "hosting_request") return "Messaging unlocks after the hosting request is accepted.";
      if (contextTag === "event_chat") return "Messaging unlocks after this event request is accepted.";
      if (contextTag === "activity") return "Messaging unlocks after at least one interaction in this thread is accepted.";
      return "Messaging unlocks once at least one request is accepted.";
    }
    if (statusTag === "declined" || statusTag === "cancelled") {
      if (activeMeta.kind === "event") return null;
      return "Messaging is locked until one interaction is accepted.";
    }
    if (activeMeta.kind === "event") return null;
    return "Messaging is locked until one interaction is accepted.";
  }, [
    acceptedInteractionContexts.length,
    activeMeta,
    activePendingContext,
    activePrimaryContext,
    chatActivated,
    hasHistoricalFreeText,
    interactionBlocked,
    otherParticipantHasWritten,
    serviceInquiryOwnFlowState,
    viewerIsServiceInquiryRecipient,
  ]);
  const showReadOnlyBroadcastFooter = Boolean(
    (activeMeta?.kind === "event" && activeMeta.canPostToEventThread === false) ||
      (activeMeta?.kind === "group" && activeMeta.canPostToGroupThread === false)
  );
  useEffect(() => {
    composerLockReasonRef.current = composerLockReason;
  }, [composerLockReason]);
  const composerDisabled = Boolean(composerLockReason || concurrentLimitReachedForStart || monthlyLimitReachedForStart);
  const showEventHostComposer = Boolean(activeMeta?.kind === "event" && activeMeta?.isEventHost && !composerDisabled);
  const canCreateActivity = Boolean(
    activeMeta?.otherUserId &&
      !interactionBlocked &&
      meId
  );
  const memberUnavailableForConnection = Boolean(
    activeMeta?.otherUserId &&
      !contactSidebarLoading &&
      (!contactSidebar || Boolean(contactSidebarError))
  );
  const chatFooterCta = useMemo<{
    state: ChatFooterCtaState;
    label: string;
    helper: string;
    disabled: boolean;
  } | null>(() => {
    if (!chatFooterCtaState) return null;
    if (memberUnavailableForConnection) {
      return {
        state: "unavailable",
        label: "Not available in chat",
        helper: "This member is not available for chat right now",
        disabled: true,
      };
    }

    if (chatFooterCtaState === "first_message_request") {
      const remaining = monthlyActivationRemaining ?? 0;
      return {
        state: "first_message_request",
        label: "Send first message",
        helper: monthlyLimitReachedForStart
          ? "No chat activations left this period"
          : concurrentLimitReachedForStart
          ? `You have ${messagingSummary?.activeLimit ?? 10} active chats. Archive one to continue.`
          : `Uses 1 activation · ${remaining} left this period`,
        disabled: monthlyLimitReachedForStart || concurrentLimitReachedForStart,
      };
    }

    return {
      state: "start_conversation",
      label: chatFooterBusy === "activate" ? "Starting..." : "Start conversation",
      helper:
        concurrentLimitReachedForStart
          ? `You have ${messagingSummary?.activeLimit ?? 10} active conversations. Archive one to continue.`
          : monthlyLimitReachedForStart
          ? "No conversations left this period"
          : monthlyActivationRemaining !== null
          ? `Uses 1 activation · ${monthlyActivationRemaining} left this period`
          : "",
      disabled: chatFooterBusy === "activate" || concurrentLimitReachedForStart || monthlyLimitReachedForStart,
    };
  }, [
    chatFooterBusy,
    chatFooterCtaState,
    concurrentLimitReachedForStart,
    memberUnavailableForConnection,
    messagingSummary?.activeLimit,
    monthlyActivationRemaining,
    monthlyLimitReachedForStart,
    requestLimitReached,
  ]);
  const showChatFooterCta = Boolean(chatFooterCta);
  const acceptedStarterContext = useMemo(() => {
    const acceptedPrimary =
      activePrimaryContext && isChatUnlockingContext(activePrimaryContext)
        ? activePrimaryContext
        : null;
    if (acceptedPrimary?.contextTag === "trip_join_request" || acceptedPrimary?.contextTag === "hosting_request") {
      return acceptedPrimary;
    }

    return (
      acceptedInteractionContexts.find(
        (context) => context.contextTag === "trip_join_request" || context.contextTag === "hosting_request"
      ) ??
      acceptedInteractionContexts.find((context) => context.contextTag === "connection_request") ??
      acceptedPrimary ??
      null
    );
  }, [acceptedInteractionContexts, activePrimaryContext]);
  const acceptedStarterMessage = useMemo(
    () => buildAcceptedStarterMessage(acceptedStarterContext),
    [acceptedStarterContext]
  );
  useEffect(() => {
    if (!activeThreadToken || !chatActivated) return;
    if (!acceptedStarterContext) return;
    // Wait until loading is done before deciding whether to prefill
    if (threadLoading) return;
    // Only prefill when there are truly no messages in this thread
    if (activeMessages.length > 0) {
      // Clear any stale prefill if messages exist
      if (threadBodyRef.current === acceptedStarterMessage) {
        setThreadBody("");
        threadBodyRef.current = "";
        setThreadBodyLen(0);
        syncComposerLen(0);
        if (composerTextareaRef.current) composerTextareaRef.current.value = "";
      }
      return;
    }

    const existingDraft = threadDraftsRef.current[activeThreadToken] ?? "";
    if (existingDraft.trim() || threadBodyRef.current.trim()) return;

    setThreadBody(acceptedStarterMessage);
    threadBodyRef.current = acceptedStarterMessage;
    setThreadBodyLen(acceptedStarterMessage.length);
    syncComposerLen(acceptedStarterMessage.length);
    if (composerTextareaRef.current) composerTextareaRef.current.value = acceptedStarterMessage;
  }, [
    acceptedStarterContext,
    acceptedStarterMessage,
    activeMessages,
    activeThreadToken,
    chatActivated,
    threadLoading,
  ]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = threads.filter((thread) => {
      const isArchived = thread.messagingState === "archived" || Boolean(archivedThreads[thread.threadId]);
      const isUnread = thread.unreadCount > 0 || Boolean(manualUnreadByThread[thread.threadId]);
      const contextTag = thread.contextTag ?? (thread.kind === "event" ? "event_chat" : thread.kind === "trip" ? "trip_join_request" : "regular_chat");
      const hasPendingRequest = Boolean(thread.hasPendingRequest);
      const isAcceptedActivityThread =
        Boolean(thread.hasAcceptedInteraction) &&
        (contextTag === "trip_join_request" || contextTag === "hosting_request" || contextTag === "activity");
      // A thread is only "active" if messaging was activated AND the activation window hasn't expired
      const lastActivity = toTime(thread.updatedAt);
      const activationExpired = Boolean(
        thread.activationCycleEnd
          ? toTime(thread.activationCycleEnd) < Date.now()
          : thread.messagingState === "active" && lastActivity < Date.now() - 30 * 24 * 60 * 60 * 1000
      );
      const messagingActivationLive = thread.messagingState === "active" && !activationExpired;
      // Connection acceptance alone does NOT make a thread "active" — only activity/trip/hosting/messaging activation does
      const isActiveThread = messagingActivationLive || thread.kind === "event" || thread.kind === "group" || isAcceptedActivityThread;
      const isPast = thread.kind === "event"
        ? toTime(thread.updatedAt) < Date.now()
        : thread.kind !== "group" && contextTag === "teacher_booking"
          ? thread.statusTag === "completed" || thread.statusTag === "expired"
          : false;
      // Treat declined threads as virtually archived — hidden from active inbox, visible in archived tab.
      // A new request on the same thread will set hasPendingRequest=true and naturally resurface it.
      const isEffectivelyDeclined =
        thread.statusTag === "declined" &&
        thread.messagingState !== "active" &&
        !hasPendingRequest &&
        !isAcceptedActivityThread;
      // Legacy threads: messaging_state=active but no activationCycleEnd and last message > 30 days ago
      const isLegacyExpired =
        thread.messagingState === "active" &&
        !thread.activationCycleEnd &&
        !isAcceptedActivityThread &&
        !hasPendingRequest &&
        toTime(thread.updatedAt) < Date.now() - 30 * 24 * 60 * 60 * 1000;
      const isHidden = isArchived || isEffectivelyDeclined || isLegacyExpired;
      const kindMatches = kindFilter === "all" || threadBucket(thread) === kindFilter;

      if (activeTab === "all" && isHidden) return false;
      if (activeTab === "archived" && !isHidden) return false;
      if (activeTab === "pending" && (!hasPendingRequest || isHidden)) return false;
      if (activeTab === "active" && (isHidden || !isActiveThread || isPast)) return false;
      if (activeTab === "active" && kindFilter === "group" && thread.isHost) return false;
      if (activeTab === "created" && (!thread.isHost || isHidden)) return false;
      if (activeTab === "past" && !isPast) return false;
      if (!kindMatches) return false;

      if (!q) return true;
      const haystack = [
        thread.title,
        thread.subtitle,
        thread.preview,
        thread.badge,
        thread.metaLabel ?? "",
        CONTEXT_LABELS[contextTag],
        STATUS_LABELS[thread.statusTag ?? "active"],
        isUnread ? "unread" : "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
    return rows.sort((a, b) => {
      if (activeTab === "active") {
        const aUnread = a.unreadCount > 0 || Boolean(manualUnreadByThread[a.threadId]);
        const bUnread = b.unreadCount > 0 || Boolean(manualUnreadByThread[b.threadId]);
        if (aUnread !== bUnread) return aUnread ? -1 : 1;
      }
      const aPinned = Boolean(pinnedThreads[a.threadId]);
      const bPinned = Boolean(pinnedThreads[b.threadId]);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      // Events: upcoming = soonest first; past = most recent first; Groups/Connections: newest first
      if (a.kind === "event" && b.kind === "event") {
        return activeTab === "past"
          ? toTime(b.updatedAt) - toTime(a.updatedAt)
          : toTime(a.updatedAt) - toTime(b.updatedAt);
      }
      if (a.kind === "group" && b.kind === "group") return toTime(b.updatedAt) - toTime(a.updatedAt);
      return toTime(b.updatedAt) - toTime(a.updatedAt);
    });
  }, [activeTab, archivedThreads, kindFilter, manualUnreadByThread, pinnedThreads, query, threadBucket, threads]);
  const kindScopedThreads = useMemo(() => {
    return threads.filter((thread) => kindFilter === "all" || threadBucket(thread) === kindFilter);
  }, [kindFilter, threadBucket, threads]);
  const tabCounts = useMemo(() => {
    const counts = { all: 0, active: 0, pending: 0, archived: 0, created: 0, past: 0 };
    for (const thread of kindScopedThreads) {
      const isArchived = thread.messagingState === "archived" || Boolean(archivedThreads[thread.threadId]);
      const contextTag = thread.contextTag ?? (thread.kind === "event" ? "event_chat" : thread.kind === "trip" ? "trip_join_request" : "regular_chat");
      const hasPendingRequest = Boolean(thread.hasPendingRequest);
      const isAcceptedActivityThread =
        Boolean(thread.hasAcceptedInteraction) &&
        (contextTag === "trip_join_request" || contextTag === "hosting_request" || contextTag === "activity");
      // A thread is only "active" if messaging was activated AND the activation window hasn't expired
      const lastActivity = toTime(thread.updatedAt);
      const activationExpired = Boolean(
        thread.activationCycleEnd
          ? toTime(thread.activationCycleEnd) < Date.now()
          : thread.messagingState === "active" && lastActivity < Date.now() - 30 * 24 * 60 * 60 * 1000
      );
      const messagingActivationLive = thread.messagingState === "active" && !activationExpired;
      // Connection acceptance alone does NOT make a thread "active" — only activity/trip/hosting/messaging activation does
      const isActiveThread = messagingActivationLive || thread.kind === "event" || thread.kind === "group" || isAcceptedActivityThread;
      const isPast = thread.kind === "event"
        ? toTime(thread.updatedAt) < Date.now()
        : thread.kind !== "group" && contextTag === "teacher_booking"
          ? thread.statusTag === "completed" || thread.statusTag === "expired"
          : false;
      const isEffectivelyDeclined =
        thread.statusTag === "declined" &&
        thread.messagingState !== "active" &&
        !hasPendingRequest &&
        !isAcceptedActivityThread;
      const isHidden = isArchived || isEffectivelyDeclined;
      if (thread.isHost && !isHidden) counts.created += 1;
      if (isPast) {
        counts.past += 1;
        counts.all += 1;
      } else if (isHidden) {
        counts.archived += 1;
      } else if (hasPendingRequest) {
        counts.pending += 1;
        if (isActiveThread && !(thread.kind === "group" && thread.isHost)) counts.active += 1;
        counts.all += 1;
      } else if (isActiveThread) {
        if (!(thread.kind === "group" && thread.isHost)) counts.active += 1;
        counts.all += 1;
      } else {
        counts.all += 1;
      }
    }
    // Add pending event invitations to the Requests count when in events view
    if (kindFilter === "event") {
      const now = Date.now();
      for (const inv of eventInvitations) {
        const eventEnd = inv.event.ends_at ?? inv.event.starts_at;
        const isExpired = eventEnd ? new Date(eventEnd).getTime() < now : false;
        if (!isExpired) counts.pending += 1;
      }
    }
    return counts;
  }, [archivedThreads, eventInvitations, kindFilter, kindScopedThreads]);
  const kindCounts = useMemo(
    () => ({
      all: threads.length,
      connection: threads.filter((thread) => threadBucket(thread) === "connection").length,
      event: threads.filter((thread) => thread.kind === "event").length,
      group: threads.filter((thread) => thread.kind === "group").length,
      booking: threads.filter((thread) => threadBucket(thread) === "booking").length,
      service: threads.filter((thread) => threadBucket(thread) === "service").length,
    }),
    [threadBucket, threads]
  );
  const pendingByKind = useMemo(() => {
    const counts = { connection: 0, event: 0, group: 0, booking: 0, service: 0 };
    for (const t of threads) {
      const isArchived = t.messagingState === "archived" || Boolean(archivedThreads[t.threadId]);
      if (isArchived) continue;
      if (!t.hasPendingRequest && t.statusTag !== "pending") continue;
      counts[threadBucket(t)] += 1;
    }
    return counts;
  }, [archivedThreads, threadBucket, threads]);
  // Once the user clicks OPEN on the cross-kind hint, we snapshot a "dismissed-at"
  // timestamp. The hint only reappears later if a pending request UPDATED at a time
  // newer than the snapshot exists — meaning something genuinely new arrived after
  // the user acknowledged the previous batch.
  const [crossKindDismissedAt, setCrossKindDismissedAt] = useState<number>(() => {
    if (typeof window === "undefined") return 0;
    try {
      const raw = window.localStorage.getItem("cx_messages_cross_kind_dismissed_at_v1");
      const n = raw ? Number(raw) : 0;
      return Number.isFinite(n) ? n : 0;
    } catch { return 0; }
  });
  const dismissCrossKindHint = useCallback(() => {
    const now = Date.now();
    setCrossKindDismissedAt(now);
    try {
      if (typeof window !== "undefined") {
        window.localStorage.setItem("cx_messages_cross_kind_dismissed_at_v1", String(now));
      }
    } catch { /* ignore */ }
  }, []);

  const crossKindPendingHint = useMemo(() => {
    if (activeTab === "archived") return null;
    type OtherKind = "booking" | "service" | "connection" | "event" | "group";
    const labels: Record<OtherKind, string> = { booking: "booking", service: "service inquiry", connection: "connection", event: "event", group: "group" };

    // Find the most recently updated pending thread that's NOT in the current kindFilter
    // AND was updated AFTER the user's last dismissal.
    let latestKind: OtherKind | null = null;
    let latestTime = -Infinity;
    const freshByKind: Record<OtherKind, number> = { booking: 0, service: 0, connection: 0, event: 0, group: 0 };
    for (const t of threads) {
      const isArchived = t.messagingState === "archived" || Boolean(archivedThreads[t.threadId]);
      if (isArchived) continue;
      if (!t.hasPendingRequest && t.statusTag !== "pending") continue;
      const k: OtherKind = threadBucket(t);
      // Don't hint towards booking/service filters if viewer has explicitly disabled them
      if (k === "booking" && viewerBookingEnabled === false) continue;
      if (k === "service" && viewerServiceEnabled === false) continue;
      // Don't hint towards event/group — not needed per product decision
      if (k === "event" || k === "group") continue;
      if (k === kindFilter) continue;
      const time = toTime(t.updatedAt);
      // Skip pending requests the user has already acknowledged in a prior session.
      if (crossKindDismissedAt && time <= crossKindDismissedAt) continue;
      freshByKind[k] += 1;
      if (time > latestTime) {
        latestTime = time;
        latestKind = k;
      }
    }
    if (!latestKind) return null;

    const otherKindsTotal = (Object.keys(freshByKind) as OtherKind[])
      .filter((k) => k !== kindFilter)
      .reduce((sum, k) => sum + freshByKind[k], 0);
    const leading = freshByKind[latestKind];
    const remainder = otherKindsTotal - leading;

    if (otherKindsTotal === 0) return null;

    const label = remainder > 0
      ? `${leading === 1 ? "1 new" : `${leading} new`} ${labels[latestKind]} request${leading === 1 ? "" : "s"} · +${remainder} elsewhere`
      : `${leading === 1 ? "1 new" : `${leading} new`} ${labels[latestKind]} request${leading === 1 ? "" : "s"}`;

    return { kind: latestKind, label };
  }, [activeTab, archivedThreads, kindFilter, threadBucket, threads, viewerBookingEnabled, viewerServiceEnabled, crossKindDismissedAt]);
  const lastCrossKindTotalRef = useRef<number>(0);
  const [crossKindPulse, setCrossKindPulse] = useState(false);
  useEffect(() => {
    const total = pendingByKind.connection + pendingByKind.event + pendingByKind.group + pendingByKind.booking + pendingByKind.service
      - (kindFilter !== "all" ? (pendingByKind as Record<string, number>)[kindFilter] ?? 0 : 0);
    const previous = lastCrossKindTotalRef.current;
    lastCrossKindTotalRef.current = total;
    if (total > previous && total > 0) {
      setCrossKindPulse(true);
      const timer = window.setTimeout(() => setCrossKindPulse(false), 3200);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [kindFilter, pendingByKind]);
  const visibleKindCounts = useMemo(
    () => ({
      all: kindCounts.connection + Math.max(kindCounts.event, threadQuotaSummary?.eventJoined ?? 0) + Math.max(kindCounts.group, threadQuotaSummary?.groupJoined ?? 0),
      connection: kindCounts.connection,
      event: Math.max(kindCounts.event, threadQuotaSummary?.eventJoined ?? 0),
      group: Math.max(kindCounts.group, threadQuotaSummary?.groupJoined ?? 0),
      booking: kindCounts.booking,
      service: kindCounts.service,
    }),
    [kindCounts, threadQuotaSummary?.eventJoined, threadQuotaSummary?.groupJoined]
  );
  const archivedKindCounts = useMemo(
    () => ({
      all: threads.filter((thread) => thread.messagingState === "archived" || Boolean(archivedThreads[thread.threadId])).length,
      connection: threads.filter((thread) => (thread.kind !== "event" && thread.kind !== "group" && thread.contextTag !== "teacher_booking") && (thread.messagingState === "archived" || Boolean(archivedThreads[thread.threadId]))).length,
      event: threads.filter((thread) => thread.kind === "event" && (thread.messagingState === "archived" || Boolean(archivedThreads[thread.threadId]))).length,
      group: threads.filter((thread) => thread.kind === "group" && (thread.messagingState === "archived" || Boolean(archivedThreads[thread.threadId]))).length,
    }),
    [archivedThreads, threads]
  );
  const inboxViewTabs = useMemo(() => {
    if (activeTab === "archived") {
      return [
        { key: "all", label: "All" },
        { key: "connection", label: "Chats" },
        { key: "event", label: "Events" },
        { key: "group", label: "Groups" },
      ] as const;
    }
    if (kindFilter === "event") {
      return [
        { key: "all", label: "All" },
        { key: "active", label: "Upcoming" },
        { key: "pending", label: "Requests" },
        { key: "created", label: "Created" },
        { key: "past", label: "Past" },
      ] as const;
    }
    if (kindFilter === "group") {
      return [
        { key: "created", label: "Admin" },
        { key: "active", label: "Member" },
        { key: "pending", label: "Requests" },
        { key: "all", label: "All" },
      ] as const;
    }
    if (kindFilter === "booking") {
      return [
        { key: "active", label: "Accepted" },
        { key: "pending", label: "Requests" },
        { key: "past", label: "Past" },
        { key: "all", label: "All" },
      ] as const;
    }
    if (kindFilter === "service") {
      return [
        { key: "active", label: "Accepted" },
        { key: "pending", label: "Requests" },
        { key: "past", label: "Past" },
        { key: "all", label: "All" },
      ] as const;
    }
    return [
      { key: "active", label: "Active" },
      { key: "pending", label: "Requests" },
      { key: "all", label: "All" },
    ] as const;
  }, [activeTab, kindFilter]);
  useEffect(() => {
    if (kindFilter !== "booking" || activeTab === "archived") return;
    let cancelled = false;
    (async () => {
      try {
        const sessionRes = await supabase.auth.getSession();
        const accessToken = sessionRes.data.session?.access_token ?? "";
        if (!accessToken) return;
        const res = await fetch("/api/teacher-bookings/usage", { headers: { Authorization: `Bearer ${accessToken}` } });
        const result = (await res.json().catch(() => null)) as { ok?: boolean; used?: number; limit?: number | null; remaining?: number | null } | null;
        if (!cancelled && res.ok && result?.ok) {
          setBookingUsage({ used: result.used ?? 0, limit: result.limit ?? null, remaining: result.remaining ?? null });
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [kindFilter, activeTab]);

  useEffect(() => {
    if (kindFilter !== "service" || activeTab === "archived") return;
    let cancelled = false;
    (async () => {
      try {
        const sessionRes = await supabase.auth.getSession();
        const accessToken = sessionRes.data.session?.access_token ?? "";
        if (!accessToken) return;
        const res = await fetch("/api/service-inquiries/usage", { headers: { Authorization: `Bearer ${accessToken}` } });
        const result = (await res.json().catch(() => null)) as { ok?: boolean; used?: number; limit?: number | null; remaining?: number | null } | null;
        if (!cancelled && res.ok && result?.ok) {
          setServiceUsage({ used: result.used ?? 0, limit: result.limit ?? null, remaining: result.remaining ?? null });
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [kindFilter, activeTab]);

  const headerQuotaMeta = useMemo(() => {
    if (activeTab === "archived") return null;
    if (kindFilter === "event") {
      const current = threadQuotaSummary?.eventCreated ?? 0;
      const limit = threadQuotaSummary?.eventLimit ?? null;
      const displayCurrent = limit === null ? current : Math.min(current, limit);
      return {
        label: "CREATED THIS MONTH",
        current: displayCurrent,
        limit,
        reached: limit !== null && current >= limit,
        upgradeHint: paidUpgradeHint("Upgrade to Plus to create more events this month."),
        compact: true,
      };
    }
    if (kindFilter === "group") {
      const dbJoined = threadQuotaSummary?.groupJoined ?? kindCounts.group;
      const limit = threadQuotaSummary?.groupLimit ?? null;
      const current = tabCounts.created;
      const displayCurrent = limit === null ? current : Math.min(current, limit);
      return {
        label: "CREATED",
        current: displayCurrent,
        limit,
        reached: limit !== null && dbJoined >= limit,
        upgradeHint: paidUpgradeHint("Leave a group or upgrade to Plus to have more group slots."),
        compact: true,
      };
    }
    if (kindFilter === "booking") {
      const used = bookingUsage?.used ?? 0;
      const limit = bookingUsage?.limit ?? null;
      const reached = limit !== null && used >= limit;
      const now = new Date();
      const firstOfNext = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
      const resetLabel = `Resets ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(firstOfNext)}`;
      return {
        label: "SENT THIS MONTH",
        sublabel: resetLabel,
        current: used,
        limit,
        reached,
        compact: false,
        upgradeHint: paidUpgradeHint("Upgrade to Plus to send more booking requests per month."),
      };
    }
    if (kindFilter === "service") {
      const used = serviceUsage?.used ?? 0;
      const limit = serviceUsage?.limit ?? null;
      const reached = limit !== null && used >= limit;
      const now = new Date();
      const firstOfNext = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
      const resetLabel = `Resets ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(firstOfNext)}`;
      return {
        label: "SENT THIS MONTH",
        sublabel: resetLabel,
        current: used,
        limit,
        reached,
        compact: false,
        upgradeHint: paidUpgradeHint("Upgrade to Plus to send more service inquiries per month."),
      };
    }
    // Early access: chats are unlimited, so the activations counter is just noise.
    if (EARLY_ACCESS_ENABLED) return null;
    const concurrentLimit = messagingSummary?.activeLimit ?? 10;
    const monthlyUsed = messagingSummary?.monthlyUsed ?? 0;
    const monthlyLimit = messagingSummary?.monthlyLimit ?? 10;
    const cycleEnd = messagingSummary?.cycleEnd ?? null;
    const resetDate = cycleEnd ? new Date(new Date(cycleEnd).getTime() + 24 * 60 * 60 * 1000) : null;
    const resetLabel = resetDate
      ? `Resets ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(resetDate)}`
      : "Resets on renewal";
    // Show monthly "Start conversation" quota as primary counter; concurrent slots shown in upgrade hint
    const monthlyReached = monthlyUsed >= monthlyLimit;
    const concurrentReached = (messagingSummary?.activeCount ?? 0) >= concurrentLimit;
    return {
      label: "ACTIVATIONS",
      sublabel: resetLabel,
      current: monthlyUsed,
      limit: monthlyLimit,
      reached: monthlyReached || concurrentReached,
      compact: false,
      upgradeHint: concurrentReached
        ? `You have ${concurrentLimit} active conversations. Archive one to start a new one.`
        : paidUpgradeHint("Upgrade to Plus to activate more conversations per month."),
    };
  }, [activeTab, bookingUsage, kindCounts.group, kindFilter, messagingSummary?.activeCount, messagingSummary?.activeLimit, serviceUsage, tabCounts, threadQuotaSummary, threads]);
  const inboxSectionLabel = useMemo(() => {
    if (activeTab === "archived") return "Archived";
    if (kindFilter === "all") return "";
    return inboxKindLabel(kindFilter);
  }, [activeTab, kindFilter]);
  useEffect(() => {
    const normalizedTab = normalizeInboxTabForKind(kindFilter, activeTab);
    if (normalizedTab === activeTab) return;
    setActiveTab(normalizedTab);
    router.replace(buildInboxUrl({ tab: normalizedTab, kind: kindFilter }), { scroll: false });
  }, [activeTab, buildInboxUrl, kindFilter, router]);

  const archivableActiveThreads = useMemo(
    () =>
      threads.filter(
        (thread) =>
          thread.threadId !== activeThreadToken &&
          !thread.isRelationshipPending &&
          thread.messagingState === "active" &&
          !archivedThreads[thread.threadId]
      ),
    [activeThreadToken, archivedThreads, threads]
  );

  useEffect(() => {
    if (activeMeta?.kind === "event") return;
    setConnectionEventsFeed([]);
    setConnectionEventsFeedLoading(false);
    setActiveCurrentEvent(null);
    setActiveEventOrganizer(null);
    setActiveEventConnectionMembers([]);
    setActiveEventConnectionCount(0);
    setFeedLightboxUrl(null);
  }, [activeMeta?.kind]);

  useEffect(() => {
    if (activeMeta?.kind !== "event" || !meId || !activeCurrentEvent?.id) return;

    let cancelled = false;

    void (async () => {
      setConnectionEventsFeedLoading(true);
      try {
        const [asRequester, asTarget] = await Promise.all([
          supabase.from("connections").select("requester_id,target_id").eq("requester_id", meId).eq("status", "accepted").limit(200),
          supabase.from("connections").select("requester_id,target_id").eq("target_id", meId).eq("status", "accepted").limit(200),
        ]);
        if (asRequester.error) throw new Error(asRequester.error.message);
        if (asTarget.error) throw new Error(asTarget.error.message);

        const allConnRows = [...(asRequester.data ?? []), ...(asTarget.data ?? [])] as Array<{ requester_id?: string; target_id?: string }>;
        const connUserIds = Array.from(
          new Set(
            allConnRows
              .map((row) => (row.requester_id === meId ? row.target_id ?? "" : row.requester_id ?? ""))
              .filter(Boolean)
          )
        );
        if (!connUserIds.length) {
          if (!cancelled) setConnectionEventsFeed([]);
          return;
        }

        const membersRes = await supabase
          .from("event_members")
          .select("event_id,user_id")
          .in("user_id", connUserIds)
          .in("status", ["host", "going", "waitlist"])
          .limit(1000);
        if (membersRes.error) throw new Error(membersRes.error.message);

        const eventIdToConnUsers: Record<string, string[]> = {};
        for (const rawRow of (membersRes.data ?? []) as Array<Record<string, unknown>>) {
          const eventId = asString(rawRow.event_id);
          const userId = asString(rawRow.user_id);
          if (!eventId || !userId || eventId === activeCurrentEvent.id) continue;
          if (!eventIdToConnUsers[eventId]) eventIdToConnUsers[eventId] = [];
          if (!eventIdToConnUsers[eventId].includes(userId)) eventIdToConnUsers[eventId].push(userId);
        }

        const feedEventIds = Object.keys(eventIdToConnUsers);
        if (!feedEventIds.length) {
          if (!cancelled) setConnectionEventsFeed([]);
          return;
        }

        const nowIso = new Date().toISOString();
        const eventsRes = await supabase
          .from("events")
          .select("*")
          .in("id", feedEventIds)
          .eq("status", "published")
          .gte("starts_at", nowIso)
          .order("starts_at", { ascending: true })
          .limit(24);
        if (eventsRes.error) throw new Error(eventsRes.error.message);

        const feedEvents = mapEventRows((eventsRes.data ?? []) as unknown[]);
        if (!feedEvents.length) {
          if (!cancelled) setConnectionEventsFeed([]);
          return;
        }

        const allConnUserIdsInFeed = Array.from(new Set(Object.values(eventIdToConnUsers).flat()));
        const profilesRes =
          allConnUserIdsInFeed.length > 0
            ? await supabase.from("profiles").select("user_id,display_name,avatar_url").in("user_id", allConnUserIdsInFeed).limit(200)
            : { data: [], error: null };
        if (profilesRes.error) throw new Error(profilesRes.error.message);

        const nameById: Record<string, string> = {};
        const avatarById: Record<string, string | null> = {};
        for (const rawProfile of (profilesRes.data ?? []) as Array<Record<string, unknown>>) {
          const userId = asString(rawProfile.user_id);
          if (!userId) continue;
          nameById[userId] = asString(rawProfile.display_name) || "Member";
          avatarById[userId] = typeof rawProfile.avatar_url === "string" && rawProfile.avatar_url.trim().length > 0 ? rawProfile.avatar_url : null;
        }

        const feed = feedEvents
          .map((eventRow) => {
            const connUsers = eventIdToConnUsers[eventRow.id] ?? [];
            return {
              id: eventRow.id,
              title: eventRow.title,
              city: eventRow.city ?? null,
              country: eventRow.country ?? null,
              startsAt: eventRow.startsAt ?? null,
              coverUrl: (eventRow.coverUrl && eventRow.coverStatus !== "rejected") ? eventRow.coverUrl : null,
              attendeeCount: connUsers.length,
              connectionNames: connUsers.slice(0, 3).map((uid) => nameById[uid] ?? "Member"),
              connectionAvatars: connUsers.slice(0, 3).map((uid) => avatarById[uid] ?? null),
            };
          })
          .filter((row) => row.attendeeCount > 0);

        if (!cancelled) setConnectionEventsFeed(feed);
      } catch {
        if (!cancelled) setConnectionEventsFeed([]);
      } finally {
        if (!cancelled) setConnectionEventsFeedLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeCurrentEvent?.id, activeMeta?.kind, meId]);

  useEffect(() => {
    if (activeMeta?.kind !== "event" || !meId || !activeCurrentEvent?.id) return;

    let cancelled = false;

    void (async () => {
      try {
        const [organizerRes, connAsReq, connAsTarget, memberRes] = await Promise.all([
          activeCurrentEvent.hostUserId
            ? supabase.from("profiles").select("user_id,display_name,avatar_url,city,country").eq("user_id", activeCurrentEvent.hostUserId).maybeSingle()
            : Promise.resolve({ data: null, error: null }),
          supabase.from("connections").select("requester_id,target_id").eq("requester_id", meId).eq("status", "accepted").limit(300),
          supabase.from("connections").select("requester_id,target_id").eq("target_id", meId).eq("status", "accepted").limit(300),
          supabase.from("event_members").select("user_id,status").eq("event_id", activeCurrentEvent.id).in("status", ["host", "going", "waitlist"]).limit(300),
        ]);

        if (cancelled) return;
        if (organizerRes.error) throw organizerRes.error;
        if (connAsReq.error) throw connAsReq.error;
        if (connAsTarget.error) throw connAsTarget.error;
        if (memberRes.error) throw memberRes.error;

        const connectionRes = { data: [...(connAsReq.data ?? []), ...(connAsTarget.data ?? [])], error: null };

        const organizerRow = organizerRes.data as Record<string, unknown> | null;
        setActiveEventOrganizer(
          organizerRow && typeof organizerRow.user_id === "string"
            ? {
                userId: organizerRow.user_id,
                displayName: asString(organizerRow.display_name) || "Organiser",
                avatarUrl: asString(organizerRow.avatar_url) || null,
                city: asString(organizerRow.city),
                country: asString(organizerRow.country),
              }
            : null
        );

        const connectedUserIds = new Set(
          ((connectionRes.data ?? []) as Array<Record<string, unknown>>)
            .map((row) => (asString(row.requester_id) === meId ? asString(row.target_id) : asString(row.requester_id)))
            .filter(Boolean)
        );

        const attendingConnectionIds = Array.from(
          new Set(
            ((memberRes.data ?? []) as Array<Record<string, unknown>>)
              .map((row) => asString(row.user_id))
              .filter((userId) => userId.length > 0 && connectedUserIds.has(userId))
          )
        );

        if (!attendingConnectionIds.length) {
          setActiveEventConnectionMembers([]);
          setActiveEventConnectionCount(0);
          return;
        }

        const attendeeProfilesRes = await supabase
          .from("profiles")
          .select("user_id,display_name,avatar_url,city,country")
          .in("user_id", attendingConnectionIds.slice(0, 24))
          .limit(24);
        if (cancelled) return;
        if (attendeeProfilesRes.error) throw attendeeProfilesRes.error;

        const attendees = ((attendeeProfilesRes.data ?? []) as Array<Record<string, unknown>>).flatMap((row) => {
          const userId = asString(row.user_id);
          if (!userId) return [];
          return [
            {
              userId,
              displayName: asString(row.display_name) || "Member",
              avatarUrl: asString(row.avatar_url) || null,
              city: asString(row.city),
              country: asString(row.country),
            } satisfies SidebarProfilePreview,
          ];
        });

        setActiveEventConnectionMembers(attendees);
        setActiveEventConnectionCount(attendingConnectionIds.length);
      } catch {
        if (cancelled) return;
        setActiveEventOrganizer(null);
        setActiveEventConnectionMembers([]);
        setActiveEventConnectionCount(0);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeCurrentEvent?.hostUserId, activeCurrentEvent?.id, activeMeta?.kind, meId]);

  useEffect(() => {
    const el = connectionFeedRef.current;
    if (!el || connectionEventsFeed.length === 0) return;

    const SPEED = 0.6;
    let raf = 0;
    let isDragging = false;
    let dragMoved = false;
    let dragStartX = 0;
    let dragScrollLeft = 0;
    let cycleWidth = 0;
    let seededScroll = false;
    let lastFrame = performance.now();

    const recalc = () => {
      cycleWidth = el.scrollWidth / 4;
      const canScroll = cycleWidth > 0 && el.scrollWidth > el.clientWidth + 10;
      if (canScroll && !seededScroll) {
        el.scrollLeft = cycleWidth;
        seededScroll = true;
      } else if (!canScroll) {
        el.scrollLeft = 0;
        seededScroll = false;
      }
    };

    const tick = (now: number) => {
      recalc();
      const canScroll = cycleWidth > 0 && el.scrollWidth > el.clientWidth + 10;
      if (!isDragging && canScroll) {
        const frameRatio = Math.min(2.5, Math.max(0.5, (now - lastFrame) / 16.6667));
        el.scrollLeft += SPEED * frameRatio;
        if (el.scrollLeft >= cycleWidth) el.scrollLeft -= cycleWidth;
        if (el.scrollLeft < 0) el.scrollLeft += cycleWidth;
      }
      lastFrame = now;
      raf = requestAnimationFrame(tick);
    };

    const onPointerDown = (event: PointerEvent) => {
      isDragging = true;
      dragMoved = false;
      dragStartX = event.clientX;
      dragScrollLeft = el.scrollLeft;
      el.dataset.dragged = "0";
      el.style.cursor = "grabbing";
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!isDragging) return;
      const delta = event.clientX - dragStartX;
      if (Math.abs(delta) > 6) {
        dragMoved = true;
        el.dataset.dragged = "1";
      }
      el.scrollLeft = dragScrollLeft - delta;
      if (cycleWidth > 0) {
        if (el.scrollLeft < 0) el.scrollLeft += cycleWidth;
        if (el.scrollLeft >= cycleWidth) el.scrollLeft -= cycleWidth;
      }
    };

    const releaseDrag = () => {
      if (!isDragging) return;
      isDragging = false;
      el.style.cursor = "grab";
      window.setTimeout(() => {
        el.dataset.dragged = dragMoved ? "0" : el.dataset.dragged ?? "0";
      }, 0);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        releaseDrag();
        return;
      }
      recalc();
      if (cycleWidth > 0 && el.scrollLeft <= 0) {
        el.scrollLeft = cycleWidth;
        seededScroll = true;
      }
    };

    el.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", releaseDrag);
    window.addEventListener("pointercancel", releaseDrag);
    window.addEventListener("blur", releaseDrag);
    document.addEventListener("visibilitychange", onVisibilityChange);
    el.style.cursor = "grab";
    recalc();
    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(recalc) : null;
    resizeObserver?.observe(el);
    const mutationObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            recalc();
          })
        : null;
    mutationObserver?.observe(el, { childList: true, subtree: true });
    const images = Array.from(el.querySelectorAll("img"));
    images.forEach((image) => image.addEventListener("load", recalc));
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", releaseDrag);
      window.removeEventListener("pointercancel", releaseDrag);
      window.removeEventListener("blur", releaseDrag);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      images.forEach((image) => image.removeEventListener("load", recalc));
      el.style.cursor = "";
      delete el.dataset.dragged;
    };
  }, [connectionEventsFeed]);


  useEffect(() => {
    if (activeMeta?.kind === "group") return;
    setActiveCurrentGroup(null);
    setActiveGroupOrganizer(null);
    setActiveGroupConnectionMembers([]);
    setActiveGroupConnectionCount(0);
  }, [activeMeta?.kind]);

  useEffect(() => {
    if (activeMeta?.kind !== "group" || !meId || !activeCurrentGroup?.id) return;

    let cancelled = false;

    void (async () => {
      try {
        const [organizerRes, connAsReqG, connAsTargetG, memberRes] = await Promise.all([
          activeCurrentGroup.hostUserId
            ? supabase.from("profiles").select("user_id,display_name,avatar_url,city,country").eq("user_id", activeCurrentGroup.hostUserId).maybeSingle()
            : Promise.resolve({ data: null, error: null }),
          supabase.from("connections").select("requester_id,target_id").eq("requester_id", meId).eq("status", "accepted").limit(300),
          supabase.from("connections").select("requester_id,target_id").eq("target_id", meId).eq("status", "accepted").limit(300),
          supabase.from("group_members").select("user_id").eq("group_id", activeCurrentGroup.id).limit(300),
        ]);

        if (cancelled) return;
        if (organizerRes.error) throw organizerRes.error;
        if (connAsReqG.error) throw connAsReqG.error;
        if (connAsTargetG.error) throw connAsTargetG.error;
        if (memberRes.error) throw memberRes.error;

        const connectionRes = { data: [...(connAsReqG.data ?? []), ...(connAsTargetG.data ?? [])], error: null };

        const organizerRow = organizerRes.data as Record<string, unknown> | null;
        setActiveGroupOrganizer(
          organizerRow && typeof organizerRow.user_id === "string"
            ? {
                userId: organizerRow.user_id,
                displayName: asString(organizerRow.display_name) || "Organiser",
                avatarUrl: asString(organizerRow.avatar_url) || null,
                city: asString(organizerRow.city),
                country: asString(organizerRow.country),
              }
            : null
        );

        const connectedUserIds = new Set(
          ((connectionRes.data ?? []) as Array<Record<string, unknown>>)
            .map((row) => (asString(row.requester_id) === meId ? asString(row.target_id) : asString(row.requester_id)))
            .filter(Boolean)
        );

        const connectionMemberIds = Array.from(
          new Set(
            ((memberRes.data ?? []) as Array<Record<string, unknown>>)
              .map((row) => asString(row.user_id))
              .filter((userId) => userId.length > 0 && connectedUserIds.has(userId))
          )
        );

        if (!connectionMemberIds.length) {
          setActiveGroupConnectionMembers([]);
          setActiveGroupConnectionCount(0);
          return;
        }

        const memberProfilesRes = await supabase
          .from("profiles")
          .select("user_id,display_name,avatar_url,city,country")
          .in("user_id", connectionMemberIds.slice(0, 24))
          .limit(24);
        if (cancelled) return;
        if (memberProfilesRes.error) throw memberProfilesRes.error;

        const members = ((memberProfilesRes.data ?? []) as Array<Record<string, unknown>>).flatMap((row) => {
          const userId = asString(row.user_id);
          if (!userId) return [];
          return [
            {
              userId,
              displayName: asString(row.display_name) || "Member",
              avatarUrl: asString(row.avatar_url) || null,
              city: asString(row.city),
              country: asString(row.country),
            } satisfies SidebarProfilePreview,
          ];
        });

        setActiveGroupConnectionMembers(members);
        setActiveGroupConnectionCount(connectionMemberIds.length);
      } catch {
        if (cancelled) return;
        setActiveGroupOrganizer(null);
        setActiveGroupConnectionMembers([]);
        setActiveGroupConnectionCount(0);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeCurrentGroup?.hostUserId, activeCurrentGroup?.id, activeMeta?.kind, meId]);

  useEffect(() => {
    if (loading) return;
    // On mobile, never auto-select a thread — user taps explicitly
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches) return;
    if (requestedThreadToken && activeThreadToken === requestedThreadToken) return;
    const activeStillVisible = activeThreadToken ? filtered.some((thread) => thread.threadId === activeThreadToken) : false;
    if (activeStillVisible) return;
    const nextThreadToken = filtered[0]?.threadId ?? null;
    if (nextThreadToken === activeThreadToken) return;
    setActiveThreadToken(nextThreadToken);
    router.replace(buildInboxUrl({ threadToken: nextThreadToken }), { scroll: false });
  }, [activeThreadToken, buildInboxUrl, filtered, loading, requestedThreadToken, router]);

  useEffect(() => {
    if (searchParams.get("activity") !== "1") return;
    // Allow direct invites (from profile page) even without an active chat
    const canOpenForDirectInvite = Boolean(activeMeta?.otherUserId && !interactionBlocked && meId);
    if ((!canCreateActivity && !canOpenForDirectInvite) || activityComposerOpen) return;

    setActivityComposerOpen(true);

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete("activity");
    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `/messages?${nextQuery}` : "/messages", { scroll: false });
  }, [activityComposerOpen, canCreateActivity, interactionBlocked, activeMeta?.otherUserId, meId, router, searchParams]);

  useEffect(() => {
    if (!activityComposerOpen || !meId) return;
    (async () => {
      try {
        const [authData, countRes] = await Promise.all([
          supabase.auth.getUser(),
          supabase
            .from("activities")
            .select("id", { count: "exact", head: true })
            .eq("requester_id", meId)
            .gte("created_at", new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()),
        ]);
        setActivityRequestsUsed(countRes.count ?? 0);
        const meta = authData.data.user?.user_metadata ?? {};
        const profileRes = await supabase.from("profiles").select("verified").eq("user_id", meId).maybeSingle();
        const isVerified = (profileRes.data as { verified?: boolean } | null)?.verified === true;
        const { getPlanIdFromMeta, getPlanLimits } = await import("@/lib/billing/limits");
        const planId = getPlanIdFromMeta(meta, isVerified);
        setActivityRequestsLimit(getPlanLimits(planId).initiatedChatsPerMonth);
      } catch {}
    })();
  }, [activityComposerOpen, meId]);

  const filteredComposeConnections = useMemo(() => {
    const needle = composeQuery.trim().toLowerCase();
    if (!needle) return composeConnectionTargets;
    return composeConnectionTargets.filter((item) => `${item.displayName} ${item.subtitle}`.toLowerCase().includes(needle));
  }, [composeConnectionTargets, composeQuery]);

  const filteredComposeTrips = useMemo(() => {
    const needle = composeQuery.trim().toLowerCase();
    if (!needle) return composeTripTargets;
    return composeTripTargets.filter((item) => `${item.displayName} ${item.subtitle}`.toLowerCase().includes(needle));
  }, [composeQuery, composeTripTargets]);

  const threadStateBanner = useMemo<{
    tone: string;
    title: string;
    body: string;
    discrete?: boolean;
    ctaLabel?: string;
    ctaHref?: string;
    ctaAction?: () => void;
  } | null>(() => {
    if (!activeMeta) return null;
    if (showChatFooterCta) return null;

    if (activeServiceInquiryContext?.statusTag === "info_shared") {
      // Answered request = open chat for both. The "Info shared" card already says so: no extra banner.
      return null;
    }

    if (activeServiceInquiryContext?.statusTag === "inquiry_followup_pending") {
      if (viewerIsServiceInquiryRecipient) {
        return {
          tone: "border-amber-300/25 bg-amber-400/10 text-amber-50",
          title: "Follow-up waiting",
          body: "Accept the conversation to convert this inquiry into a normal active chat.",
          ctaLabel: requestActionBusyId === `${activeServiceInquiryContext.id}:convert` ? "Activating..." : "Accept conversation",
          ctaAction: () => void convertServiceInquiryConversation(),
        };
      }

      return {
        tone: "",
        discrete: true,
        title: "Waiting for teacher approval",
        body: "Your free follow-up has been sent. The teacher can now accept the conversation.",
      };
    }

    if (activeMeta.isRelationshipPending && activePendingContext) {
      if (activePendingContext.contextTag === "service_inquiry") {
        return null;
      }
      // teacher_booking already shows "Private class booking · expires in N days" in the header.
      // Don't repeat the same info in an inline banner.
      if (activePendingContext.contextTag === "teacher_booking") {
        return null;
      }
      const expiresInDays = daysUntilPendingExpiry(activePendingContext);
      return {
        tone: "",
        discrete: true,
        title: "Pending request",
        body:
          expiresInDays !== null
            ? `Expires in ${expiresInDays} day${expiresInDays === 1 ? "" : "s"}.`
            : "Waiting for the other member to respond.",
      };
    }

    if (monthlyLimitReachedForStart) {
      const limit = messagingSummary?.monthlyLimit ?? 10;
      const cycleEnd = messagingSummary?.cycleEnd ?? null;
      const resetDate = cycleEnd ? new Date(new Date(cycleEnd).getTime() + 24 * 60 * 60 * 1000) : null;
      const resetLabel = resetDate
        ? `Resets ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(resetDate)}`
        : "resets on your renewal date";
      return {
        tone: "border-fuchsia-300/30 bg-fuchsia-500/10 text-fuchsia-100",
        title: `You've used all ${limit} conversation starts this period`,
        body: EARLY_ACCESS_ENABLED
          ? `${resetLabel}. Monthly limits keep Conxion spam-free during early access.`
          : `${resetLabel}. Upgrade to activate more conversations.`,
        ...(EARLY_ACCESS_ENABLED ? {} : { ctaLabel: "Upgrade to continue", ctaHref: "/pricing" }),
      };
    }

    if (concurrentLimitReachedForStart) {
      const limit = messagingSummary?.activeLimit ?? 10;
      return {
        tone: "border-rose-300/25 bg-rose-500/10 text-rose-100",
        title: `You have ${limit} active conversations`,
        body: "Archive one to continue.",
        ctaLabel: "View active threads",
        ctaAction: () => setArchiveToContinueOpen(true),
      };
    }

    if (activeMessagingState === "archived") {
      return {
        tone: "",
        discrete: true,
        title: "Archived conversation",
        body: "Start conversation to reactivate chat.",
      };
    }

    if (!composerLockReason) return null;

    return null;
  }, [
    activeMessagingState,
    activeMeta,
    activePendingContext,
    composerLockReason,
    concurrentLimitReachedForStart,
    messagingSummary?.activeLimit,
    messagingSummary?.monthlyLimit,
    monthlyLimitReachedForStart,
    activeServiceInquiryContext,
    convertServiceInquiryConversation,
    requestActionBusyId,
    canSendFreeServiceInquiryFollowup,
    serviceInquiryFollowupUsed,
    showChatFooterCta,
    viewerIsServiceInquiryRecipient,
    viewerIsServiceInquiryRequester,
  ]);

  const visibleActiveMessages = useMemo(
    () =>
      activeMessages.filter((message) => {
        const messageType = message.messageType ?? "text";
        if (messageType === "text") return true;
        // Include non-text messages that have renderable card content
        const meta = message.metadata ?? {};
        if (typeof meta.card_type === "string") return true; // e.g. teacher_inquiry_share
        const ctag = message.contextTag ?? "";
        if (ctag === "activity" || ctag === "service_inquiry") return true;
        if (messageType === "request") return true; // request lifecycle events
        return false;
      }),
    [activeMessages]
  );

  const chatRows = useMemo(() => {
    const rows: Array<
      { type: "day"; key: string; label: string } | { type: "unread"; key: string } | { type: "message"; key: string; message: MessageItem }
    > = [];
    let lastDay = "";
    let unreadInserted = false;
    const unreadAfterTime = activeLastReadAt ? toTime(activeLastReadAt) : 0;

    visibleActiveMessages.forEach((message) => {
      const date = new Date(message.createdAt);
      const dayKey = Number.isNaN(date.getTime())
        ? ""
        : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      if (dayKey && dayKey !== lastDay) {
        rows.push({
          type: "day",
          key: `day-${dayKey}`,
          label: formatChatDayLabel(message.createdAt),
        });
        lastDay = dayKey;
      }

      if (
        !unreadInserted &&
        unreadAfterTime > 0 &&
        message.senderId !== meId &&
        toTime(message.createdAt) > unreadAfterTime
      ) {
        rows.push({ type: "unread", key: `unread-${message.id}` });
        unreadInserted = true;
      }

      rows.push({
        type: "message",
        key: message.id,
        message,
      });
    });

    return rows;
  }, [activeLastReadAt, meId, visibleActiveMessages]);

  // Latest message id per booking_id — only that card shows action buttons
  const latestBookingMessageId = useMemo(() => {
    const latest: Record<string, string> = {};
    activeMessages.forEach((msg) => {
      if (msg.contextTag !== "teacher_booking") return;
      const bId = asString((asRecord(msg.metadata)).booking_id);
      if (!bId) return;
      if (!latest[bId] || msg.createdAt > activeMessages.find((m) => m.id === latest[bId])!.createdAt) {
        latest[bId] = msg.id;
      }
    });
    return latest;
  }, [activeMessages]);

  // Current status of each booking = the status on its newest card (older cards would otherwise keep saying "Pending").
  const latestBookingStatus = useMemo(() => {
    const map: Record<string, ThreadStatusTag> = {};
    for (const [bookingId, messageId] of Object.entries(latestBookingMessageId)) {
      const msg = activeMessages.find((m) => m.id === messageId);
      if (msg?.statusTag) map[bookingId] = msg.statusTag;
    }
    return map;
  }, [activeMessages, latestBookingMessageId]);

  const parsedMessagesById = useMemo(() => {
    const map: Record<string, { replyToId: string | null; postTag: string | null; text: string }> = {};
    activeMessages.forEach((message) => {
      map[message.id] = parseReplyPayload(message.body);
    });
    return map;
  }, [activeMessages]);

  const messageById = useMemo(() => {
    const map: Record<string, MessageItem> = {};
    activeMessages.forEach((message) => {
      map[message.id] = message;
    });
    return map;
  }, [activeMessages]);

  const latestReadOutgoingMessageId = useMemo(() => {
    if (!meId || activeMeta?.kind !== "direct") return null;
    const peerReadTime = toTime(activePeerLastReadAt);
    if (peerReadTime <= 0) return null;

    let latestId: string | null = null;
    let latestTime = 0;

    activeMessages.forEach((message) => {
      if (message.senderId !== meId) return;
      if (message.status === "sending" || message.status === "failed" || message.localOnly) return;
      const createdAtMs = toTime(message.createdAt);
      if (createdAtMs <= 0 || createdAtMs > peerReadTime) return;
      if (createdAtMs >= latestTime) {
        latestTime = createdAtMs;
        latestId = message.id;
      }
    });

    return latestId;
  }, [activeMessages, activeMeta?.kind, activePeerLastReadAt, meId]);

  const conversationSearchMatches = useMemo(() => {
    const needle = conversationSearchQuery.trim().toLowerCase();
    if (!needle) return [] as string[];
    return activeMessages
      .filter((message) => {
        const parsed = parsedMessagesById[message.id] ?? parseReplyPayload(message.body);
        return parsed.text.toLowerCase().includes(needle);
      })
      .map((message) => message.id);
  }, [activeMessages, conversationSearchQuery, parsedMessagesById]);

  const currentConversationSearchMatchId =
    conversationSearchMatches.length > 0 ? conversationSearchMatches[Math.min(conversationSearchIndex, conversationSearchMatches.length - 1)] : null;

  const conversationSearchMatchSet = useMemo(() => new Set(conversationSearchMatches), [conversationSearchMatches]);
  const activePinnedMessages = activeThreadToken ? pinnedMessagesByThread[activeThreadToken] ?? [] : [];

  const scrollToLatest = useCallback((smooth = false) => {
    const el = chatScrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? "smooth" : "auto",
    });
  }, []);

  const focusConversationSearchMatch = useCallback((messageId: string) => {
    const target = messageRefs.current[messageId];
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      setShowJumpToLatest(distance > 260);
    };
    onScroll();
    el.addEventListener("scroll", onScroll);
    return () => el.removeEventListener("scroll", onScroll);
  }, [activeThreadToken, activeMessages.length]);

  // Close message menu on any chat scroll — never stale
  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const close = () => setOpenMessageMenuId(null);
    el.addEventListener("scroll", close, { passive: true });
    return () => el.removeEventListener("scroll", close);
  });

  // Close thread row menu + inbox filter on inbox list scroll — never stale
  useEffect(() => {
    const el = inboxListScrollRef.current;
    if (!el) return;
    const close = () => {
      setOpenThreadRowMenuId(null);
      setInboxFilterMenuOpen(false);
    };
    el.addEventListener("scroll", close, { passive: true });
    return () => el.removeEventListener("scroll", close);
  });

  useEffect(() => {
    if (!activeThreadToken) return;
    const t1 = window.setTimeout(() => scrollToLatest(false), 60);
    const t2 = window.setTimeout(() => scrollToLatest(false), 250);
    return () => { window.clearTimeout(t1); window.clearTimeout(t2); };
  }, [activeThreadToken, scrollToLatest]);

  useEffect(() => {
    setConversationSearchQuery("");
    setConversationSearchIndex(0);
  }, [activeThreadToken]);

  useEffect(() => {
    if (!conversationSearchQuery.trim()) {
      setConversationSearchIndex(0);
      return;
    }
    setConversationSearchIndex((prev) => {
      if (conversationSearchMatches.length === 0) return 0;
      return Math.min(prev, conversationSearchMatches.length - 1);
    });
  }, [conversationSearchMatches.length, conversationSearchQuery]);

  useEffect(() => {
    if (!currentConversationSearchMatchId) return;
    const timer = window.setTimeout(() => {
      focusConversationSearchMatch(currentConversationSearchMatchId);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [currentConversationSearchMatchId, focusConversationSearchMatch]);

  // A chat opens at the newest message and stays there while cards, requests and photos finish
  // loading (they used to push the view back up, so chats opened near the top). Once the person
  // scrolls up themselves it lets go, and takes over again when they're back at the bottom.
  const stickToBottomRef = useRef(true);
  const chatHasMessages = activeMessages.length > 0;
  useEffect(() => {
    stickToBottomRef.current = true;
  }, [activeThreadToken]);
  useEffect(() => {
    const el = chatScrollEl;
    if (!el || !chatHasMessages) return;
    const pin = () => {
      if (stickToBottomRef.current) el.scrollTop = el.scrollHeight;
    };
    const release = () => {
      stickToBottomRef.current = false;
    };
    const onScroll = () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) stickToBottomRef.current = true;
    };
    el.addEventListener("wheel", release, { passive: true });
    el.addEventListener("touchmove", release, { passive: true });
    el.addEventListener("mousedown", release); // dragging the scrollbar on a computer
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("load", pin, true); // photos and previews that finish loading
    const observer = typeof MutationObserver !== "undefined" ? new MutationObserver(pin) : null;
    observer?.observe(el, { childList: true, subtree: true });
    pin();
    return () => {
      el.removeEventListener("wheel", release);
      el.removeEventListener("touchmove", release);
      el.removeEventListener("mousedown", release);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("load", pin, true);
      observer?.disconnect();
    };
  }, [activeThreadToken, chatHasMessages, chatScrollEl]);

  // Scroll to bottom when messages first load for a thread, or when near bottom / own message
  const prevThreadTokenRef = useRef<string | null>(null);
  useEffect(() => {
    const el = chatScrollEl;
    if (!el || activeMessages.length === 0) return;
    const isNewThread = prevThreadTokenRef.current !== activeThreadToken;
    prevThreadTokenRef.current = activeThreadToken;
    if (isNewThread) {
      scrollToLatest(false);
      const t = window.setTimeout(() => scrollToLatest(false), 200);
      return () => window.clearTimeout(t);
    }
    const last = activeMessages[activeMessages.length - 1];
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance < 180 || last?.senderId === meId) {
      scrollToLatest(true);
    }
  }, [activeMessages, activeThreadToken, chatScrollEl, meId, scrollToLatest]);

  useEffect(() => {
    if (!activeMeta?.threadId || !activeMeta.otherUserId || activeMeta.kind !== "direct") {
      return;
    }

    let cancelled = false;
    const poll = async () => {
      const res = await supabase
        .from("thread_participants")
        .select("last_read_at")
        .eq("thread_id", activeMeta.threadId as string)
        .eq("user_id", activeMeta.otherUserId as string)
        .maybeSingle();
      if (cancelled || res.error) return;
      const row = res.data as { last_read_at?: string | null } | null;
      setActivePeerLastReadAt(row?.last_read_at ?? null);
    };

    void poll();
    const intervalId = window.setInterval(() => void poll(), 15000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [activeMeta?.kind, activeMeta?.otherUserId, activeMeta?.threadId]);

  useEffect(() => {
    setPeerTyping(false);
    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }

    const threadScopeId = activeMeta ? (activeMeta.kind === "connection" ? activeMeta.connectionId : activeMeta.threadId) : null;
    if (!meId || !activeMeta || !threadScopeId || !activeThreadToken) {
      if (typingChannelRef.current) {
        void supabase.removeChannel(typingChannelRef.current);
        typingChannelRef.current = null;
      }
      return;
    }

    if (typingChannelRef.current) {
      void supabase.removeChannel(typingChannelRef.current);
      typingChannelRef.current = null;
    }

    const channel = supabase.channel(`messages-typing-${activeMeta.kind}-${threadScopeId}`);
    channel.on("broadcast", { event: "typing" }, (payload) => {
      const actorId = typeof payload.payload?.userId === "string" ? payload.payload.userId : "";
      if (!actorId || actorId === meId) return;
      setPeerTyping(true);
      if (typingTimeoutRef.current) {
        window.clearTimeout(typingTimeoutRef.current);
      }
      typingTimeoutRef.current = window.setTimeout(() => {
        setPeerTyping(false);
        typingTimeoutRef.current = null;
      }, 2400);
    });
    channel.subscribe();
    typingChannelRef.current = channel;

    return () => {
      if (typingTimeoutRef.current) {
        window.clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }
      void supabase.removeChannel(channel);
      if (typingChannelRef.current === channel) {
        typingChannelRef.current = null;
      }
    };
  }, [activeMeta, activeThreadToken, meId]);

  // Realtime subscription — scoped to the currently opened thread only
  useEffect(() => {
    const threadId = activeMeta?.threadId ?? null;

    if (realtimeChatChannelRef.current) {
      void supabase.removeChannel(realtimeChatChannelRef.current);
      realtimeChatChannelRef.current = null;
    }

    if (!threadId || !meId) return;

    const channel = supabase
      .channel(`dm-chat-${threadId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "thread_messages",
          filter: `thread_id=eq.${threadId}`,
        },
        (payload) => {
          const row = payload.new as {
            id: string;
            sender_id: string;
            body: string;
            created_at: string;
            message_type?: string;
            context_tag?: string;
            status_tag?: string;
            metadata?: unknown;
          };
          // Skip own messages — already added optimistically
          if (row.sender_id === meId) return;
          setActiveMessages((prev) => {
            if (prev.some((m) => m.id === row.id)) return prev;
            const incoming: MessageItem = {
              id: row.id,
              senderId: row.sender_id,
              body: row.body ?? "",
              createdAt: row.created_at,
              messageType: normalizeMessageType(row.message_type),
              contextTag: normalizeContextTag(row.context_tag),
              statusTag: normalizeStatusTag(row.status_tag),
              metadata: parseContextMetadata(row.metadata),
              status: "sent",
              localOnly: false,
            };
            return [...prev, incoming];
          });
          // Update thread preview in the sidebar
          setThreads((prev) =>
            [...prev.map((t) =>
              t.threadId === activeThreadToken
                ? { ...t, preview: row.body ?? "", updatedAt: row.created_at }
                : t
            )].sort((a, b) => toTime(b.updatedAt) - toTime(a.updatedAt))
          );
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "thread_messages",
          filter: `thread_id=eq.${threadId}`,
        },
        (payload) => {
          const row = payload.new as {
            id: string;
            status_tag?: string;
            metadata?: unknown;
          };
          setActiveMessages((prev) =>
            prev.map((m) =>
              m.id === row.id
                ? { ...m, statusTag: normalizeStatusTag(row.status_tag), metadata: parseContextMetadata(row.metadata) }
                : m
            )
          );
        }
      )
      .subscribe();

    realtimeChatChannelRef.current = channel;

    return () => {
      void supabase.removeChannel(channel);
      realtimeChatChannelRef.current = null;
    };
  }, [activeMeta?.threadId, meId]);

  const sendTypingPing = useCallback(() => {
    if (!meId || !typingChannelRef.current || !threadBodyRef.current.trim()) return;
    const now = Date.now();
    if (now - typingLastSentAtRef.current < 1200) return;
    typingLastSentAtRef.current = now;
    void typingChannelRef.current.send({
      type: "broadcast",
      event: "typing",
      payload: { userId: meId, at: now },
    });
  }, [meId]);

  useEffect(() => {
    if (!meId || !activeMeta || !typingChannelRef.current) return;
    const trimmed = threadBodyRef.current.trim();
    if (!trimmed) return;

    const now = Date.now();
    if (now - typingLastSentAtRef.current < 1200) return;
    typingLastSentAtRef.current = now;

    void typingChannelRef.current.send({
      type: "broadcast",
      event: "typing",
      payload: { userId: meId, at: now },
    });
  }, [activeMeta, meId, threadBodyLen]);

  useEffect(() => {
    if (
      reactionsServerSupported ||
      !meId ||
      !activeMeta ||
      !activeThreadToken ||
      !supportsSyncedMessageReactions(activeMeta.kind)
    ) {
      return;
    }
    const threadScopeId = activeMeta.kind === "connection" ? activeMeta.connectionId : activeMeta.threadId;
    if (!threadScopeId) return;

    const timer = window.setTimeout(() => {
      void loadThreadReactions({
        kind: activeMeta.kind,
        threadScopeId,
        viewerId: meId,
        threadToken: activeThreadToken,
      });
    }, 3000);

    return () => window.clearTimeout(timer);
  }, [activeMeta, activeThreadToken, loadThreadReactions, meId, reactionsServerSupported]);

  const copyMessageBody = useCallback(async (body: string) => {
    try {
      await navigator.clipboard.writeText(body);
      setThreadInfo("Message copied.");
    } catch {
      setThreadError("Clipboard is unavailable in this browser.");
    }
  }, []);

  const toggleMessageReaction = useCallback(
    async (message: MessageItem, emoji: string) => {
      if (!meId || !activeMeta) return;

      const threadKind = activeMeta.kind;
      const threadScopeId = activeMeta.kind === "connection" ? activeMeta.connectionId : activeMeta.threadId;
      if (!threadScopeId) return;

      const current = messageReactions[message.id] ?? [];
      const existing = current.find((item) => item.emoji === emoji);
      const hasMine = Boolean(existing?.mine);

      const applyLocalToggle = () =>
        setMessageReactions((prev) => {
          const list = [...(prev[message.id] ?? [])];
          const index = list.findIndex((item) => item.emoji === emoji);

        if (hasMine) {
          if (index >= 0) {
            const item = list[index];
            const nextCount = Math.max(0, item.count - 1);
            if (nextCount === 0) {
              list.splice(index, 1);
            } else {
              list[index] = { ...item, count: nextCount, mine: false };
            }
          }
        } else if (index >= 0) {
          const item = list[index];
          list[index] = { ...item, count: item.count + 1, mine: true };
        } else {
          list.push({ emoji, count: 1, mine: true });
        }

        const next = { ...prev };
        if (list.length === 0) {
          delete next[message.id];
        } else {
          next[message.id] = list;
        }
          if (activeThreadToken) {
            setLocalReactionsByThread((prevStore) => ({ ...prevStore, [activeThreadToken]: next }));
          }
          return next;
        });

      applyLocalToggle();

      if (!supportsSyncedMessageReactions(threadKind)) {
        setThreadInfo("Reactions on this chat stay on this device for now.");
        return;
      }

      if (!reactionsServerSupported || message.localOnly) {
        return;
      }

      try {
        if (hasMine) {
          const res = await supabase
            .from("message_reactions")
            .delete()
            .eq("message_id", message.id)
            .eq("thread_kind", threadKind)
            .eq("thread_id", threadScopeId)
            .eq("reactor_id", meId)
            .eq("emoji", emoji);
          if (res.error) throw new Error(res.error.message);
        } else {
          const res = await supabase.from("message_reactions").insert({
            message_id: message.id,
            thread_kind: threadKind,
            thread_id: threadScopeId,
            reactor_id: meId,
            emoji,
          });
          if (res.error && !res.error.message.toLowerCase().includes("duplicate")) {
            throw new Error(res.error.message);
          }
        }

        await loadThreadReactions({
          kind: threadKind,
          threadScopeId,
          viewerId: meId,
          threadToken: activeThreadToken ?? undefined,
        });
      } catch (e: unknown) {
        const messageText = e instanceof Error ? e.message : "Failed to update reaction.";
        const lower = messageText.toLowerCase();
        if (
          lower.includes("relation") ||
          lower.includes("schema cache") ||
          lower.includes("does not exist") ||
          lower.includes("permission denied")
        ) {
          setReactionsServerSupported(false);
          setThreadInfo("Reactions are saved locally for now. Server sync will resume automatically.");
          return;
        }
        setThreadInfo("Reaction saved locally. Server sync is temporarily unavailable.");
      }
    },
    [activeMeta, activeThreadToken, loadThreadReactions, meId, messageReactions, reactionsServerSupported]
  );

  const focusMessageTarget = useCallback((messageId: string) => {
    const target = messageRefs.current[messageId];
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMessageId(messageId);
    window.setTimeout(() => {
      setHighlightedMessageId((prev) => (prev === messageId ? null : prev));
    }, 1400);
  }, []);

  const onMessagePointerDown = useCallback((messageId: string, event: ReactPointerEvent) => {
    if (event.pointerType !== "touch") return;
    swipeGestureRef.current = {
      messageId,
      startX: event.clientX,
      startY: event.clientY,
      endX: event.clientX,
      endY: event.clientY,
    };
  }, []);

  const onMessagePointerMove = useCallback((messageId: string, event: ReactPointerEvent) => {
    if (event.pointerType !== "touch") return;
    if (!swipeGestureRef.current || swipeGestureRef.current.messageId !== messageId) return;
    swipeGestureRef.current.endX = event.clientX;
    swipeGestureRef.current.endY = event.clientY;
  }, []);

  const onMessagePointerUp = useCallback(
    (message: MessageItem, event: ReactPointerEvent) => {
      if (event.pointerType !== "touch") return;
      if (!swipeGestureRef.current || swipeGestureRef.current.messageId !== message.id) return;

      const { startX, startY, endX, endY } = swipeGestureRef.current;
      swipeGestureRef.current = null;

      const deltaX = endX - startX;
      const deltaY = endY - startY;
      if (Math.abs(deltaX) < 72 || Math.abs(deltaY) > 28) return;

      const parsed = parseReplyPayload(message.body);
      setReplyTo({
        id: message.id,
        senderId: message.senderId,
        body: parsed.text,
        createdAt: message.createdAt,
      });
    },
    []
  );

  const openReportFromMessage = useCallback((messageId: string) => {
    setReportFromMessageId(messageId);
    setReportOpen(true);
  }, []);

  const goToConversationSearchMatch = useCallback(
    (direction: "prev" | "next") => {
      if (conversationSearchMatches.length === 0) return;
      setConversationSearchIndex((prev) => {
        if (direction === "next") {
          return (prev + 1) % conversationSearchMatches.length;
        }
        return (prev - 1 + conversationSearchMatches.length) % conversationSearchMatches.length;
      });
    },
    [conversationSearchMatches.length]
  );

  const deleteOwnMessage = useCallback(
    async (message: MessageItem) => {
      if (!meId || message.senderId !== meId) return;
      if (message.localOnly) {
        setActiveMessages((prev) => prev.filter((item) => item.id !== message.id));
        if (activeThreadToken) {
          setPinnedMessagesByThread((prev) => {
            const current = prev[activeThreadToken] ?? [];
            if (!current.some((item) => item.id === message.id)) return prev;
            const filtered = current.filter((item) => item.id !== message.id);
            if (filtered.length === 0) {
              const copy = { ...prev };
              delete copy[activeThreadToken];
              return copy;
            }
            return { ...prev, [activeThreadToken]: filtered };
          });
        }
        setThreadInfo("Message removed.");
        return;
      }

      try {
        if (activeMeta?.kind === "connection" && activeMeta.connectionId) {
          const res = await supabase
            .from("messages")
            .delete({ count: "exact" })
            .eq("id", message.id)
            .eq("connection_id", activeMeta.connectionId)
            .eq("sender_id", meId);
          if (res.error) throw new Error(res.error.message);
          if (!res.count) throw new Error("This message couldn't be deleted. Please try again.");
        } else if ((activeMeta?.kind === "trip" || activeMeta?.kind === "direct" || activeMeta?.kind === "event" || activeMeta?.kind === "group") && activeMeta.threadId) {
          // Server function first: the table rule also needs a participant row, which some direct chats
          // lack, so the plain delete matched nothing and the message came back (no error shown).
          const rpcRes = await supabase.rpc("cx_delete_own_message", { p_message_id: message.id });
          if (rpcRes.error) {
            const res = await supabase
              .from("thread_messages")
              .delete({ count: "exact" })
              .eq("id", message.id)
              .eq("thread_id", activeMeta.threadId)
              .eq("sender_id", meId);
            if (res.error) throw new Error(res.error.message);
            if (!res.count) throw new Error("This message couldn't be deleted. Please try again.");
          } else if (rpcRes.data !== true) {
            throw new Error("This message couldn't be deleted. Please try again.");
          }
        } else {
          throw new Error("Delete is unavailable for this message.");
        }

        const remaining = activeMessagesRef.current.filter((item) => item.id !== message.id);
        const wasNewest = activeMessagesRef.current[activeMessagesRef.current.length - 1]?.id === message.id;
        setActiveMessages((prev) => prev.filter((item) => item.id !== message.id));
        if (activeThreadToken && wasNewest) {
          const newest = remaining[remaining.length - 1];
          const nextPreview = newest ? toSingleLineText(parseReplyPayload(newest.body).text, 120) : "";
          setThreads((prev) =>
            prev.map((thread) =>
              thread.threadId === activeThreadToken ? { ...thread, preview: nextPreview || "Message deleted." } : thread
            )
          );
        }
        if (activeThreadToken) {
          setPinnedMessagesByThread((prev) => {
            const current = prev[activeThreadToken] ?? [];
            if (!current.some((item) => item.id === message.id)) return prev;
            const filtered = current.filter((item) => item.id !== message.id);
            if (filtered.length === 0) {
              const copy = { ...prev };
              delete copy[activeThreadToken];
              return copy;
            }
            return { ...prev, [activeThreadToken]: filtered };
          });
        }
        // The message is already gone from the screen; a full reload showed the loading skeleton and
        // jumped the chat back to the top.
        setThreadInfo("Message deleted.");
      } catch (e: unknown) {
        setThreadError(e instanceof Error ? toUserMessage(e.message) : "Failed to delete message.");
      }
    },
    [activeMeta, activeThreadToken, meId]
  );

  return (
    <div ref={pageRootRef} className="font-sans flex h-[100dvh] max-h-[100svh] min-h-[100svh] flex-col overflow-hidden overscroll-none bg-[#08090c] text-white">
      <PullToRefreshIndicator pullY={pullY} refreshing={ptrRefreshing} />
      {/* In an open chat on a phone the bottom nav goes away (the chat has its own back button), like other chat apps. */}
      <Nav hideMobileTabBar={mobileThreadOpen} />

      <main
        data-kb-pad
        className={[
          "flex min-h-0 flex-1 overflow-hidden overscroll-none md:pb-0",
          mobileThreadOpen ? "pb-[env(safe-area-inset-bottom)]" : "pb-[calc(env(safe-area-inset-bottom)+56px)]",
        ].join(" ")}
      >
        <aside
          className={[
            "z-10 w-full min-h-0 flex-col overflow-hidden border-r border-white/10 bg-[linear-gradient(180deg,rgba(11,12,16,0.98),rgba(8,9,12,0.99))] md:w-[420px] lg:w-[440px] md:flex",
            mobileThreadOpen ? "hidden" : "flex",
          ].join(" ")}
        >
          <div className="flex flex-col gap-4 px-3 pt-4 pb-2 sm:px-4 sm:pt-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-2">
                  <h1 data-tour="tour-inbox-heading" className="shrink-0 text-2xl font-bold leading-tight">Inbox</h1>
                  {inboxSectionLabel ? (
                    <span className="bg-gradient-to-r from-[#6ee7f9] to-[#d946ef] bg-clip-text text-[11px] font-black uppercase tracking-[0.18em] text-transparent">
                      {inboxSectionLabel}
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {headerQuotaMeta ? (
                    <div className="flex flex-col items-end gap-0.5 text-right">
                      {headerQuotaMeta.reached && !EARLY_ACCESS_ENABLED ? (
                        <Link
                          href="/pricing"
                          title={headerQuotaMeta.upgradeHint}
                          className="hidden bg-gradient-to-r from-[#6ee7f9] to-[#d946ef] bg-clip-text text-[10px] font-black uppercase tracking-[0.16em] text-transparent transition-opacity hover:opacity-80 sm:inline"
                        >
                          Upgrade to Plus
                        </Link>
                      ) : null}
                      <div className="flex items-center gap-1.5">
                        <span className={headerQuotaMeta.compact ? "text-[8px] font-semibold uppercase tracking-[0.08em] text-slate-500" : "text-[9px] font-semibold uppercase tracking-[0.12em] text-slate-400"}>{headerQuotaMeta.label}</span>
                        <span className={headerQuotaMeta.reached ? "text-[13px] font-bold tabular-nums text-[#FFC6FA]" : "text-[13px] font-bold tabular-nums text-white"}>
                          {headerQuotaMeta.current} / {headerQuotaMeta.limit ?? "∞"}
                        </span>
                      </div>
                      {"sublabel" in headerQuotaMeta && headerQuotaMeta.sublabel ? (
                        <span className="text-[9px] font-medium uppercase tracking-[0.08em] text-slate-500">{headerQuotaMeta.sublabel}</span>
                      ) : null}
                    </div>
                  ) : null}
                  {kindFilter !== "event" && kindFilter !== "group" ? (
                  <button
                    data-tour="tour-compose"
                    aria-label="New Message"
                    onClick={() => setComposeOpen(true)}
                    className="flex size-11 items-center justify-center rounded-full bg-[#0df2f2]/10 text-[#0df2f2] transition-colors hover:bg-[#0df2f2]/20"
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: 20 }}>
                      edit_square
                    </span>
                  </button>
                  ) : null}
                </div>
              </div>

            <div className="relative w-full h-11">
              <div className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-[#90cbcb]">
                <span className="material-symbols-outlined" style={{ fontSize: 20 }}>
                  search
                </span>
              </div>
              <input
                ref={searchInputRef}
                className="block h-full w-full rounded-full border-none bg-black/30 py-2 pl-10 pr-3 text-sm text-white placeholder-[#90cbcb] transition-shadow focus:outline-none focus:ring-2 focus:ring-[#0df2f2]/50"
                placeholder={
                  kindFilter === "event" ? "Search events…"
                  : kindFilter === "group" ? "Search groups…"
                  : kindFilter === "booking" ? "Search bookings…"
                  : kindFilter === "service" ? "Search service inquiries…"
                  : kindFilter === "connection" ? "Search chats…"
                  : "Search messages…"
                }
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="absolute inset-y-0 right-2 inline-flex items-center justify-center px-2 text-slate-400 transition-colors hover:text-white"
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 18 }}>
                    close
                  </span>
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-1.5 min-w-0">
              <div data-tour="tour-inbox-tabs" className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {inboxViewTabs.map((tab) => {
                const archiveMode = activeTab === "archived";
                const selected = archiveMode ? kindFilter === tab.key : activeTab === tab.key;
                const count = archiveMode
                  ? archivedKindCounts[tab.key as keyof typeof archivedKindCounts]
                  : tabCounts[tab.key as keyof typeof tabCounts];
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => (archiveMode ? selectArchiveKindFilter(tab.key as InboxKindFilter) : selectFilterTab(tab.key as FilterTab))}
                    data-testid={`thread-filter-${tab.key}`}
                    className={[
                      "min-h-8 shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors",
                      selected
                        ? "border-[#0df2f2]/40 bg-[#0df2f2]/20 text-[#0df2f2]"
                        : "border-transparent bg-transparent text-[#90cbcb] hover:text-white",
                    ].join(" ")}
                  >
                    {tab.label}
                    {tab.key !== "all" ? (
                      <span
                        className={[
                          "ml-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold tabular-nums",
                          selected ? "bg-white/10" : "bg-transparent text-current/70",
                        ].join(" ")}
                      >
                        {count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
              </div>
              <div className="relative shrink-0 pl-1.5" ref={inboxFilterMenuRef}>
                <button
                  type="button"
                  onClick={() => setInboxFilterMenuOpen((prev) => !prev)}
                  data-testid="thread-filter-menu-button"
                  data-tour="tour-inbox-filter"
                  className={[
                    "relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors",
                    inboxFilterMenuOpen || kindFilter !== "connection" || activeTab === "archived"
                      ? "border-[#f2d9ff]/40 bg-[#f2d9ff]/10 text-[#f2d9ff]"
                      : "border-white/10 bg-white/[0.03] text-[#90cbcb] hover:border-white/20 hover:text-white",
                  ].join(" ")}
                  aria-label="Open inbox filters"
                >
                  <span className="material-symbols-outlined text-[18px]">tune</span>
                  {crossKindPendingHint ? (
                    <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-[#d946ef] shadow-[0_0_8px_rgba(217,70,239,0.8)]" />
                  ) : null}
                </button>
                {inboxFilterMenuOpen ? (
                  <div
                    data-testid="thread-filter-menu"
                    className="absolute right-0 top-full z-40 mt-2 w-56 rounded-2xl border border-white/10 bg-[#11161d] p-2 shadow-2xl"
                  >
                    {([
                      { key: "connection", label: "Chats", count: visibleKindCounts.connection, pending: pendingByKind.connection, show: true },
                      { key: "event", label: "Events", count: visibleKindCounts.event, pending: pendingByKind.event, show: true },
                      { key: "group", label: "Groups", count: visibleKindCounts.group, pending: pendingByKind.group, show: true },
                      { key: "booking", label: "Bookings", count: visibleKindCounts.booking, pending: pendingByKind.booking, show: viewerBookingEnabled !== false },
                      { key: "service", label: "Service Inquiries", count: visibleKindCounts.service, pending: pendingByKind.service, show: viewerServiceEnabled !== false },
                    ] as const).filter((o) => o.show).map((option) => {
                      const selected = kindFilter === option.key && activeTab !== "archived";
                      return (
                        <button
                          key={option.key}
                          type="button"
                          onClick={() => selectKindFilter(option.key)}
                          className={[
                            "flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition-colors",
                            selected ? "bg-[#24182f] text-[#f2d9ff]" : "text-slate-200 hover:bg-white/[0.05]",
                          ].join(" ")}
                        >
                          <span className="flex items-center gap-2">
                            {option.label}
                            {option.pending > 0 ? (
                              <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#d946ef] shadow-[0_0_6px_rgba(217,70,239,0.7)]" />
                            ) : null}
                          </span>
                          <span className="text-[11px] font-bold tabular-nums text-inherit/70">{option.count}</span>
                        </button>
                      );
                    })}
                    <div className="my-2 h-px bg-white/10" />
                    <button
                      type="button"
                      onClick={selectArchivedFilter}
                      className={[
                        "flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition-colors",
                        activeTab === "archived" ? "bg-[#24182f] text-[#f2d9ff]" : "text-slate-200 hover:bg-white/[0.05]",
                      ].join(" ")}
                    >
                      <span>Archive</span>
                      <span className="text-[11px] font-bold tabular-nums text-inherit/70">{archivedKindCounts.all}</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div ref={inboxListScrollRef} className="flex-1 space-y-1.5 overflow-y-auto overscroll-y-contain p-2">
            {error ? (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</div>
            ) : null}
            {!loading && crossKindPendingHint ? (
              <div className="relative mb-1.5">
                {crossKindPulse ? (
                  <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 animate-ping rounded-xl bg-[#d946ef]/25" />
                ) : null}
                <button
                  type="button"
                  onClick={() => { setCrossKindPulse(false); dismissCrossKindHint(); selectKindFilter(crossKindPendingHint.kind); }}
                  className={[
                    "group relative flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition",
                    crossKindPulse
                      ? "border-[#d946ef]/60 bg-gradient-to-r from-[#d946ef]/20 to-[#6ee7f9]/20 shadow-[0_0_18px_rgba(217,70,239,0.45)]"
                      : "border-[#d946ef]/30 bg-gradient-to-r from-[#d946ef]/10 to-[#6ee7f9]/10 hover:from-[#d946ef]/20 hover:to-[#6ee7f9]/20",
                  ].join(" ")}
                >
                  <span className="flex items-center gap-2 text-[12px] font-semibold text-white">
                    <span className="relative inline-flex h-2 w-2">
                      {crossKindPulse ? (
                        <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-[#d946ef]/80" />
                      ) : null}
                      <span className="relative inline-block h-2 w-2 rounded-full bg-[#d946ef] shadow-[0_0_8px_rgba(217,70,239,0.8)]" />
                    </span>
                    {crossKindPendingHint.label}
                  </span>
                  <span className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#f2d9ff] transition group-hover:text-white">
                    Open
                    <span className="material-symbols-outlined text-[14px]">arrow_forward</span>
                  </span>
                </button>
              </div>
            ) : null}
            {loading ? (
              <div className="divide-y divide-white/[0.04] p-2">
                {Array.from({ length: 6 }).map((_, index) => (
                  <div key={index} className="flex min-h-[86px] items-center gap-3 px-3 py-3 animate-pulse">
                    <div className="h-12 w-12 rounded-full bg-white/10" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="h-4 w-28 rounded bg-white/10" />
                        <div className="h-3 w-12 rounded bg-white/10" />
                      </div>
                      <div className="h-3 w-24 rounded bg-white/10" />
                      <div className="h-3 w-3/4 rounded bg-white/10" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filtered.length === 0 && !(kindFilter === "event" && activeTab === "pending" && eventInvitations.some((inv) => { const t = inv.event.ends_at ?? inv.event.starts_at; return !t || new Date(t).getTime() > Date.now(); })) ? (
              <div className="p-3 text-sm text-[#90cbcb]">
                {query.trim() ? `No chats match "${query.trim()}".` : "No chats here yet. Try another tab."}
              </div>
            ) : (
              <div className="animate-fade-in space-y-1.5">
              {/* Event invitation cards */}
              {kindFilter === "event" && activeTab === "pending" ? (() => {
                const now = Date.now();
                const activeInvitations = eventInvitations.filter((inv) => {
                  const eventEnd = inv.event.ends_at ?? inv.event.starts_at;
                  return !eventEnd || new Date(eventEnd).getTime() > now;
                });
                if (activeInvitations.length === 0) return null;
                return activeInvitations.map((inv) => (
                  <div key={inv.id} className="mx-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      {inv.event.cover_url ? (
                        <img src={inv.event.cover_url} alt="" className="h-12 w-12 rounded-xl object-cover shrink-0" />
                      ) : (
                        <div className="h-12 w-12 rounded-xl bg-white/10 shrink-0 flex items-center justify-center">
                          <span className="material-symbols-outlined text-slate-400 text-[20px]">event</span>
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{inv.event.title}</p>
                        {inv.event.starts_at ? (
                          <p className="text-xs text-slate-400">
                            {new Date(inv.event.starts_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                            {inv.event.city ? ` · ${inv.event.city}` : ""}
                          </p>
                        ) : null}
                        {inv.inviter ? (
                          <p className="text-xs text-slate-500 mt-0.5">Invited by {inv.inviter.display_name}</p>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={invitationBusyId === inv.id}
                        onClick={async () => {
                          setInvitationBusyId(inv.id);
                          try {
                            const sessionRes = await supabase.auth.getSession();
                            const token = sessionRes.data.session?.access_token ?? "";
                            const res = await fetch(`/api/events/invitations/${encodeURIComponent(inv.id)}`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                              body: JSON.stringify({ action: "accept" }),
                            });
                            const j = res.ok ? await res.json().catch(() => null) : null;
                            if (j?.ok) {
                              setEventInvitations((prev) => prev.filter((i) => i.id !== inv.id));
                              if (j.event_id) router.push(`/events/${encodeURIComponent(j.event_id)}`);
                            }
                          } catch { /* ignore */ } finally { setInvitationBusyId(null); }
                        }}
                        className="flex-1 rounded-full bg-gradient-to-r from-cyan-400 to-violet-500 py-2 text-xs font-bold text-white hover:opacity-90 transition disabled:opacity-50"
                      >
                        {invitationBusyId === inv.id ? "Joining…" : "Accept"}
                      </button>
                      <button
                        type="button"
                        disabled={invitationBusyId === inv.id}
                        onClick={async () => {
                          setInvitationBusyId(inv.id);
                          try {
                            const sessionRes = await supabase.auth.getSession();
                            const token = sessionRes.data.session?.access_token ?? "";
                            await fetch(`/api/events/invitations/${encodeURIComponent(inv.id)}`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                              body: JSON.stringify({ action: "decline" }),
                            });
                            setEventInvitations((prev) => prev.filter((i) => i.id !== inv.id));
                          } catch { /* ignore */ } finally { setInvitationBusyId(null); }
                        }}
                        className="rounded-full border border-white/10 px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition disabled:opacity-50"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ));
              })() : null}
              {filtered.map((thread) => {
                const mutedUntil = mutedUntilByThread[thread.threadId];
                const isMuted = Boolean(mutedUntil && toTime(mutedUntil) > clockMs);
                const isPinned = Boolean(pinnedThreads[thread.threadId]);
                const rowMenuOpen = openThreadRowMenuId === thread.threadId;
                const isUnread = thread.unreadCount > 0 || Boolean(manualUnreadByThread[thread.threadId]);
                const rowPreview = toSingleLineText(thread.preview.trim() || thread.subtitle.trim() || "No messages yet.", 84);
                const threadUsesCoverAvatar = thread.kind === "event" || thread.kind === "group";
                const activateThread = () => {
                  const nextKind = normalizeThreadKindFilter(thread.kind);
                  if (activeThreadToken === thread.threadId && typeof window !== "undefined" && !window.matchMedia("(max-width: 767px)").matches) {
                    setOpenThreadRowMenuId(null);
                    return;
                  }
                  setOpenThreadRowMenuId(null);
                  setKindFilter(nextKind);
                  setManualUnreadByThread((prev) => {
                    if (!prev[thread.threadId]) return prev;
                    const copy = { ...prev };
                    delete copy[thread.threadId];
                    return copy;
                  });
                  setThreads((prev) => prev.map((row) => (row.threadId === thread.threadId ? { ...row, unreadCount: 0 } : row)));
                  if (typeof window !== "undefined") {
                    window.dispatchEvent(new CustomEvent("cx:thread-read", { detail: { threadToken: thread.threadId } }));
                    window.dispatchEvent(new CustomEvent("cx:manual-unread-changed"));
                  }
                  if (typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches) {
                    setOpenMessageMenuId(null);
                    setMobileThreadOpen(true);
                    setActiveThreadToken(thread.threadId);
                    router.push(buildInboxUrl({ threadToken: thread.threadId, kind: nextKind }), { scroll: false });
                    return;
                  }
                  setActiveThreadToken(thread.threadId);
                  router.replace(buildInboxUrl({ threadToken: thread.threadId, kind: nextKind }), { scroll: false });
                };
                return (
                  <div
                    key={thread.threadId}
                    className="relative group"
                    data-thread-token={thread.threadId}
                    onMouseEnter={() => {
                      if (isUnread) setHoveredUnreadThreadId(thread.threadId);
                    }}
                    onMouseLeave={() => {
                      setHoveredUnreadThreadId((prev) => (prev === thread.threadId ? null : prev));
                    }}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={`${thread.title}${isUnread ? ", unread" : ""}: ${rowPreview}`}
                      aria-current={activeThreadToken === thread.threadId ? "true" : undefined}
                      data-testid="thread-row"
                      data-thread-token={thread.threadId}
                      className={[
                        "w-full min-h-[86px] text-left group flex items-center gap-3 rounded-xl px-3 py-3 transition-colors",
                        activeThreadToken === thread.threadId
                          ? "bg-white/[0.04]"
                          : "bg-transparent hover:bg-white/[0.02]",
                        recentlyUpdatedThreadIds[thread.threadId] ? "bg-[#1a1018]/60" : "",
                      ].join(" ")}
                      onClick={activateThread}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          activateThread();
                        }
                      }}
                    >
                      <div
                        className={[
                          "relative z-10 h-12 w-12 shrink-0 overflow-hidden border border-white/10 bg-[#223838]",
                          threadUsesCoverAvatar ? "rounded-2xl" : "rounded-full",
                        ].join(" ")}
                      >
                        {thread.avatarUrl ? (
                          <img
                            src={thread.avatarUrl}
                            alt={thread.title}
                            className="absolute inset-0 h-full w-full object-cover"
                            onError={(e) => {
                              const el = e.currentTarget;
                              el.style.display = "none";
                              const parent = el.parentElement;
                              if (parent && !parent.querySelector(".avatar-fallback-icon")) {
                                const fb = document.createElement("div");
                                fb.className = "avatar-fallback-icon flex h-full w-full items-center justify-center text-cyan-100/80";
                                fb.innerHTML = `<span class="material-symbols-outlined" style="font-size:14px">${thread.kind === "event" ? "event" : thread.kind === "group" ? "groups" : "person"}</span>`;
                                parent.appendChild(fb);
                              }
                            }}
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-cyan-100/80">
                            <span className="material-symbols-outlined" style={{ fontSize: 14 }}>
                              {thread.kind === "event" ? "event" : thread.kind === "group" ? "groups" : "person"}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <p className={`truncate text-[15px] leading-tight ${isUnread ? "font-semibold text-white" : "font-medium text-[#e8f4f4]"}`}>
                                {thread.title}
                              </p>
                              {thread.isHost && (thread.kind === "group" || thread.kind === "event") ? (
                                <span className="shrink-0 text-[10px] font-medium text-[#0df2f2]/60">Organiser</span>
                              ) : null}
                              {thread.contextTag === "teacher_booking" && meId ? (
                                <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${thread.requesterId === meId ? "border-cyan-300/35 bg-cyan-300/10 text-cyan-200" : "border-fuchsia-300/35 bg-fuchsia-300/10 text-fuchsia-200"}`}>
                                  {/* Who this person is to you (was "Sent"/"Received", which stayed after the request was answered). */}
                                  {thread.requesterId === meId ? "Teacher" : "Student"}
                                </span>
                              ) : null}
                              {(thread.messagingState === "archived" || Boolean(archivedThreads[thread.threadId])) ? (
                                <span className="shrink-0 text-[10px] font-medium text-white/30">Archived</span>
                              ) : null}
                            </div>
                            <p className={`mt-1 truncate text-[13px] leading-snug ${isUnread ? "text-[#f5e6f0]" : "text-[#c3dddd]"}`}>
                              {rowPreview}
                            </p>
                          </div>
                          <div className="relative flex shrink-0 items-start gap-2 pl-1" data-thread-row-menu="true">
                            <div className="flex min-w-[36px] items-center justify-end gap-1">
                              <p className={`text-[11px] leading-tight ${isUnread ? "text-[#f472b6]" : "text-[#7fd8e0]"}`}>
                                {formatRelative(thread.updatedAt)}
                              </p>
                              {isUnread ? <span data-testid="thread-unread-dot" className="h-2 w-2 rounded-full bg-[#db2777]" /> : null}
                            </div>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setOpenThreadRowMenuId((prev) => (prev === thread.threadId ? null : thread.threadId));
                              }}
                              data-testid="thread-row-menu-button"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-white/5 hover:text-[#f5a5cf]"
                              aria-label="Thread row actions"
                            >
                              <span className="material-symbols-outlined" style={{ fontSize: 13, lineHeight: 1 }}>
                                more_vert
                              </span>
                            </button>
                            {rowMenuOpen ? (
                              <div
                                className="absolute right-0 top-full z-40 mt-1 w-40 rounded-xl border border-white/10 bg-[#101616] p-2 shadow-xl"
                                onClick={(event) => event.stopPropagation()}
                                data-thread-row-menu="true"
                                data-testid="thread-row-menu"
                              >
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    if (isPinned) {
                                      void unpinThread(thread.threadId, thread.dbThreadId);
                                    } else {
                                      void pinThread(thread.threadId, thread.dbThreadId);
                                    }
                                    setOpenThreadRowMenuId(null);
                                  }}
                                  data-testid={isPinned ? "thread-unpin" : "thread-pin"}
                                  className="flex w-full items-center gap-2 px-2 py-2 text-left text-xs text-slate-200 transition-colors hover:text-white"
                                >
                                  <span className="material-symbols-outlined text-sm">
                                    {isPinned ? "keep_off" : "push_pin"}
                                  </span>
                                  {isPinned ? "Unpin" : "Pin to top"}
                                </button>
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    void setThreadUnreadState(thread, !isUnread);
                                  }}
                                  data-testid={isUnread ? "thread-mark-read" : "thread-mark-unread"}
                                  className="mt-0.5 flex w-full items-center gap-2 px-2 py-2 text-left text-xs text-slate-200 transition-colors hover:text-white"
                                >
                                  <span className="material-symbols-outlined text-sm">
                                    {isUnread ? "drafts" : "mark_email_unread"}
                                  </span>
                                  {isUnread ? "Mark as read" : "Mark as unread"}
                                </button>
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    if (isMuted) {
                                      void unmuteThread(thread.threadId, thread.dbThreadId);
                                    } else {
                                      void muteThreadForHours(thread.threadId, thread.dbThreadId, 8);
                                    }
                                    setOpenThreadRowMenuId(null);
                                  }}
                                  className="mt-0.5 flex w-full items-center gap-2 px-2 py-2 text-left text-xs text-slate-200 transition-colors hover:text-white"
                                >
                                  <span className="material-symbols-outlined text-sm">
                                    {isMuted ? "notifications_active" : "notifications_paused"}
                                  </span>
                                  {isMuted ? "Unmute" : "Mute"}
                                </button>
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    if (archivedThreads[thread.threadId]) {
                                      void unarchiveThread(thread.threadId, thread.dbThreadId);
                                    } else if (thread.kind === "group") {
                                      void openGroupExitModal({ id: thread.groupId ?? "", title: thread.title, isHost: thread.isHost === true });
                                    } else if (thread.kind === "event" && thread.isHost) {
                                      setEventArchiveTarget({ threadToken: thread.threadId, dbThreadId: thread.dbThreadId, eventId: thread.eventId ?? "", title: thread.title });
                                      setEventArchiveError(null);
                                      setEventArchiveModalOpen(true);
                                    } else {
                                      void archiveThread(thread.threadId, thread.dbThreadId);
                                    }
                                    setOpenThreadRowMenuId(null);
                                  }}
                                  data-testid={archivedThreads[thread.threadId] ? "thread-unarchive" : "thread-archive"}
                                  className="mt-0.5 flex w-full items-center gap-2 px-2 py-2 text-left text-xs text-slate-200 transition-colors hover:text-white"
                                >
                                  <span className="material-symbols-outlined text-sm">
                                    {archivedThreads[thread.threadId] ? "unarchive" : "archive"}
                                  </span>
                                  {archivedThreads[thread.threadId] ? "Unarchive" : "Archive"}
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </div>

                        <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
                          {isPinned ? (
                            <span
                              data-testid="thread-pinned-indicator"
                              className="material-symbols-outlined shrink-0 text-slate-300/90"
                              style={{ fontSize: 12 }}
                              title="Pinned"
                            >
                              push_pin
                            </span>
                          ) : null}
                          {isMuted ? (
                            <span
                              data-testid="thread-muted-indicator"
                              className="material-symbols-outlined shrink-0 text-slate-300/90"
                              style={{ fontSize: 12 }}
                              title="Muted"
                            >
                              notifications_off
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {hoveredUnreadThreadId === thread.threadId && isUnread ? (
                      <div className="absolute left-12 right-10 top-full z-50 mt-1.5 rounded-xl border border-white/10 bg-[#101616]/95 p-2.5 shadow-2xl backdrop-blur-sm">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#f39acb]">Unread preview</p>
                        <p
                          className="mt-1 text-[12px] leading-snug text-[#f1dde8]"
                          style={{ display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}
                        >
                          {rowPreview || "New activity in this chat."}
                        </p>
                        <div className="mt-2 flex justify-end">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              void setThreadUnreadState(thread, false);
                              setHoveredUnreadThreadId(null);
                            }}
                            className="rounded-full border border-[#db2777]/40 bg-[#db2777]/15 px-2.5 py-1 text-[10px] font-semibold text-[#ffd9ee] hover:bg-[#db2777]/25"
                          >
                            Mark read
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
              </div>
            )}
	          </div>
        </aside>

        <section
          className={[
            mobileThreadOpen ? "flex flex-col" : "hidden md:flex md:flex-col",
            "min-h-0 min-w-0 flex-1 overflow-hidden bg-[linear-gradient(180deg,rgba(10,11,15,0.99),rgba(7,8,11,0.99))]",
          ].join(" ")}
        >
          {showThreadPlaceholderSkeleton ? (
            <div className="flex h-full flex-col animate-pulse">
              {/* Header skeleton — matches real header */}
              <div className="flex min-h-[72px] items-center gap-3 border-b border-white/10 px-3 py-3 sm:px-6 md:min-h-[88px]">
                {/* Back button (mobile only, functional so user can exit skeleton) */}
                <button aria-label="Back"
                  type="button"
                  onClick={() => setMobileThreadOpen(false)}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/20 text-slate-200 md:hidden"
                  style={{ animation: "none" }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 20 }}>arrow_back</span>
                </button>
                <div className="h-11 w-11 shrink-0 rounded-full bg-white/[0.15]" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-4 w-36 rounded bg-white/[0.15]" />
                  <div className="h-3 w-24 rounded bg-white/[0.10]" />
                </div>
                <div className="flex gap-2">
                  <div className="h-8 w-8 rounded-full bg-white/[0.10]" />
                  <div className="h-8 w-8 rounded-full bg-white/[0.10]" />
                </div>
              </div>
              {/* Messages area skeleton */}
              <div className="flex flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
                <div className="flex justify-start"><div className="h-10 w-[55%] rounded-2xl bg-white/[0.12]" /></div>
                <div className="flex justify-end"><div className="h-10 w-[45%] rounded-2xl bg-white/[0.12]" /></div>
                <div className="flex justify-start"><div className="h-16 w-[70%] rounded-2xl bg-white/[0.12]" /></div>
                <div className="flex justify-end"><div className="h-10 w-[60%] rounded-2xl bg-white/[0.12]" /></div>
                <div className="flex justify-start"><div className="h-10 w-[40%] rounded-2xl bg-white/[0.12]" /></div>
                <div className="flex justify-end"><div className="h-14 w-[50%] rounded-2xl bg-white/[0.12]" /></div>
              </div>
              {/* Input area skeleton */}
              <div className="border-t border-white/10 px-3 py-2.5 sm:px-6 sm:py-3">
                <div className="h-11 w-full rounded-full bg-white/[0.12]" />
              </div>
            </div>
          ) : !activeMeta ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <div className="max-w-md flex flex-col items-center">
                <div className="mb-6 rounded-full bg-[#162a2a] p-8">
                  <span className="material-symbols-outlined text-[#224949]" style={{ fontSize: 64 }}>
                    forum
                  </span>
                </div>
                <h2 className="text-2xl font-bold text-white mb-2">
                  {activeThreadToken && threadError ? "This chat isn't available" : "Thread Inbox"}
                </h2>
                <p className="text-[#90cbcb] mb-8">
                  {activeThreadToken && threadError
                    ? "It may have been deleted, or the link is wrong. Pick a chat from your inbox."
                    : "Select a connection or trip thread to start chatting."}
                </p>
                {activeThreadToken && threadError ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileThreadOpen(false);
                      setOpenMessageMenuId(null);
                      setActiveThreadToken(null);
                      router.replace(buildInboxUrl({ threadToken: null }));
                    }}
                    className="flex items-center gap-2 rounded-full bg-[#0df2f2] px-6 py-3 font-bold text-[#052328] transition-all hover:bg-[#0be0e0]"
                  >
                    <span className="material-symbols-outlined">arrow_back</span>
                    <span>Back to inbox</span>
                  </button>
                ) : kindFilter !== "event" && kindFilter !== "group" ? (
                <button
                  type="button"
                  onClick={() => setComposeOpen(true)}
                  className="flex items-center gap-2 rounded-full bg-[#0df2f2] px-6 py-3 font-bold text-[#052328] transition-all hover:bg-[#0be0e0]"
                >
                  <span className="material-symbols-outlined">add_comment</span>
                  <span>Start new thread</span>
                </button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 min-w-0 flex-1">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <header className="flex min-h-[72px] items-center justify-between border-b border-white/10 bg-[linear-gradient(180deg,rgba(15,16,20,0.98),rgba(11,12,16,0.98))] px-4 py-3 sm:px-6 sm:py-4 md:h-[88px]">
                <div className="flex items-center gap-4 min-w-0">
                  {mobileThreadOpen ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileThreadOpen(false);
                        setOpenMessageMenuId(null);
                        setActiveThreadToken(null);
                        router.replace(buildInboxUrl({ threadToken: null }));
                      }}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/20 text-slate-200 hover:border-cyan-300/35 hover:text-cyan-100 md:hidden"
                      aria-label="Back to inbox"
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: 20 }}>
                        arrow_back
                      </span>
                    </button>
                  ) : null}
                  {activeMeta.otherUserId ? (
                    <Link href={`/profile/${activeMeta.otherUserId}`} className="shrink-0">
                      <div className="relative h-10 w-10 overflow-hidden rounded-full border border-white/10 bg-[#223838] transition-colors hover:border-cyan-300/40">
                        {activeMeta.avatarUrl ? (
                          <Image
                            src={activeMeta.avatarUrl}
                            alt={activeMeta.title}
                            fill
                            sizes="40px"
                            loader={remoteImageLoader}
                            unoptimized
                            className="object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-cyan-100/80">
                            <span className="material-symbols-outlined" style={{ fontSize: 16 }}>
                              person
                            </span>
                          </div>
                        )}
                      </div>
                    </Link>
                  ) : (() => {
                    const avatarContent = (
                      <>
                        {activeMeta.avatarUrl ? (
                          <Image
                            src={activeMeta.avatarUrl}
                            alt={activeMeta.title}
                            fill
                            sizes="40px"
                            loader={remoteImageLoader}
                            unoptimized
                            className="object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-cyan-100/80">
                            <span className="material-symbols-outlined" style={{ fontSize: 16 }}>
                              {activeMeta.kind === "event" ? "event" : activeMeta.kind === "group" ? "groups" : "person"}
                            </span>
                          </div>
                        )}
                      </>
                    );
                    const avatarClass = [
                      "relative h-10 w-10 shrink-0 overflow-hidden border border-white/10 bg-[#223838]",
                      activeMeta.kind === "event" || activeMeta.kind === "group" ? "rounded-2xl" : "rounded-full",
                    ].join(" ");
                    if (activeMeta.kind === "event" && activeMeta.eventId) {
                      return <Link href={`/events/${activeMeta.eventId}`} className={`${avatarClass} transition-opacity hover:opacity-80`}>{avatarContent}</Link>;
                    }
                    return <div className={avatarClass}>{avatarContent}</div>;
                  })()}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {activeMeta.otherUserId ? (
                        <Link href={`/profile/${activeMeta.otherUserId}`} className="truncate text-base font-bold text-white hover:text-cyan-200 sm:text-lg">
                          {activeMeta.title}
                        </Link>
                      ) : (
                        <h2 className="truncate text-base font-bold text-white sm:text-lg">{activeMeta.title}</h2>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-[#90cbcb] sm:text-xs">
                      {activeMeta.subtitle}
                      {!EARLY_ACCESS_ENABLED && (chatActivated || (activeMessages.length > 0 && !composerLockReason && !chatFooterCtaState)) ? (
                        <span className="ml-1.5 text-[10px] text-slate-400">
                          {activeConversationDaysLeft === null
                            ? "Active"
                            : activeConversationDaysLeft > 0
                            ? `Active ${activeConversationDaysLeft}d`
                            : activeMeta?.activationCycleEnd
                            ? "Expires today"
                            : "Active"}
                        </span>
                      ) : null}
                    </p>
                  </div>
                </div>

                <div className="relative flex items-center gap-2">
                  {canCreateActivity ? (
                    <>
                      {/* Phones have no hover, and the faded word read as a watermark: show a clear button there. */}
                      <button
                        type="button"
                        onClick={() => setActivityComposerOpen(true)}
                        aria-label="Invite to activity"
                        className="inline-flex h-9 items-center gap-1 rounded-full border border-[#00F5FF]/30 bg-[#00F5FF]/10 px-3 text-[11px] font-bold text-[#00F5FF] sm:hidden"
                      >
                        <span className="material-symbols-outlined text-[16px]">add</span>
                        Activity
                      </button>
                      <button
                        type="button"
                        onClick={() => setActivityComposerOpen(true)}
                        aria-label="Invite to activity"
                        className="hidden select-none bg-gradient-to-r from-[#00F5FF] via-[#58E9FF] to-[#FF00FF] bg-clip-text text-[28px] font-black uppercase leading-none tracking-[-0.07em] text-transparent opacity-[0.18] transition-opacity hover:opacity-40 sm:block"
                      >
                        Activity
                      </button>
                    </>
                  ) : null}
                  {threadPrefsInLocalMode ? (
                    <span className="hidden rounded-full border border-cyan-300/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-100 sm:inline-flex">
                      Local prefs mode
                    </span>
                  ) : null}
                </div>
              </header>

              <div className="relative flex min-h-0 flex-1 flex-col">
                {conversationSearchQuery.trim() ? (
                  <div className="z-20 border-b border-white/[0.06] bg-[rgba(8,9,12,0.96)] px-4 py-2 sm:px-6">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/35">Search in conversation</p>
                        <p className="truncate text-[12px] text-white/70">
                          {conversationSearchMatches.length > 0
                            ? `${Math.min(conversationSearchIndex + 1, conversationSearchMatches.length)} of ${conversationSearchMatches.length} matches`
                            : "No matches found"}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => goToConversationSearchMatch("prev")}
                          disabled={conversationSearchMatches.length === 0}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.03] text-white/70 transition hover:border-cyan-300/25 hover:text-cyan-100 disabled:opacity-40"
                          aria-label="Previous match"
                        >
                          <span className="material-symbols-outlined text-[16px]">keyboard_arrow_up</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => goToConversationSearchMatch("next")}
                          disabled={conversationSearchMatches.length === 0}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.03] text-white/70 transition hover:border-cyan-300/25 hover:text-cyan-100 disabled:opacity-40"
                          aria-label="Next match"
                        >
                          <span className="material-symbols-outlined text-[16px]">keyboard_arrow_down</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConversationSearchQuery("")}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.03] text-white/70 transition hover:border-cyan-300/25 hover:text-cyan-100"
                          aria-label="Clear conversation search"
                        >
                          <span className="material-symbols-outlined text-[15px]">close</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}
                {pinnedPendingContexts.length > 0 ? (
                  <div
                    data-testid="thread-pending-contexts"
                    className="z-20 border-b border-cyan-300/12 bg-[linear-gradient(180deg,rgba(7,10,14,0.98),rgba(9,12,16,0.98))] shadow-[0_10px_30px_rgba(0,0,0,0.22)]"
                  >
                    <div className="space-y-px">
                      {pinnedPendingContexts.map((pendingContext) => {
                        const pendingContextActions = pendingActionsForContext(pendingContext);
                        const serviceInquiryDetails = describeServiceInquiryRequest(pendingContext);
                        const tripJoinDetails = describeTripJoinRequest(pendingContext);
                        const hostingRequestDetails = describeHostingRequest(pendingContext);
                        const tripJoinBannerDetails = isTripJoinLikeContext(pendingContext)
                          ? tripJoinDetails.filter((detail) => detail.label === "Note")
                          : tripJoinDetails;
                        const activityDetails = describeActivityRequest(pendingContext);
                        const allDetails = [...serviceInquiryDetails, ...tripJoinBannerDetails, ...hostingRequestDetails, ...activityDetails];
                        const expiryDays = daysUntilPendingExpiry(pendingContext);
                        const bookingWhen =
                          pendingContext.contextTag === "teacher_booking"
                            ? [
                                typeof pendingContext.metadata.session_date === "string" ? formatBookingShortDate(pendingContext.metadata.session_date) : "",
                                typeof pendingContext.metadata.session_time === "string" ? formatBookingShortTime(pendingContext.metadata.session_time) : "",
                              ].filter(Boolean).join(" · ")
                            : "";
                        const bannerTitle = isTripJoinLikeContext(pendingContext) ? "Join Trip" : pendingContext.title || CONTEXT_LABELS[pendingContext.contextTag];
                        const rawMetaDesc =
                          isTripJoinLikeContext(pendingContext)
                            ? formatTripJoinBannerMeta(tripJoinDetails) || describeContextMeta(pendingContext)
                            : bookingWhen || describeContextMeta(pendingContext);
                        // Don't repeat what the title already says ("Teaching services — Private classes · Private classes").
                        const metaDesc = rawMetaDesc
                          .split(" · ")
                          .filter((part) => part.trim() && !bannerTitle.toLowerCase().includes(part.trim().toLowerCase()))
                          .join(" · ");
                        return (
                          <div
                            key={pendingContext.id}
                            data-testid="thread-pending-context-card"
                            data-chat-context
                            className="border-y border-white/10 px-4 py-3 sm:px-6"
                            style={{ background: "linear-gradient(90deg, rgba(13,242,242,0.16) 0%, rgba(217,59,255,0.14) 100%)" }}
                          >
                            <div className="flex items-start justify-between gap-4">
                              <div className="min-w-0 flex-1">
                                <p className="text-xs text-slate-300">
                                  <span className="font-semibold text-slate-100">
                                    {isTripJoinLikeContext(pendingContext) ? "Join Trip" : pendingContext.title || CONTEXT_LABELS[pendingContext.contextTag]}
                                  </span>
                                  {metaDesc ? <span className="text-slate-500"> · {metaDesc}</span> : null}
                                  {expiryDays !== null && pendingContext.contextTag !== "teacher_booking" ? (
                                    <span className="text-slate-500"> · expires in {expiryDays} day{expiryDays === 1 ? "" : "s"}</span>
                                  ) : null}
                                </p>
                                {allDetails.length > 0 ? (
                                  <p className="mt-0.5 text-[11px] text-slate-500">
                                    {allDetails.map((d) => `${d.label}: ${d.value}`).join(" · ")}
                                  </p>
                                ) : null}
                              </div>
                              {pendingContextActions.length > 0 ? (
                                <div className="flex shrink-0 items-center gap-2">
                                  {pendingContextActions.map((action) => {
                                    const busy = requestActionBusyId === `${pendingContext.id}:${action.key}`;
                                    const isAccept = action.key === "accept";
                                    const isDecline = action.key === "decline";
                                    return (
                                      <button
                                        key={`${pendingContext.id}:${action.key}`}
                                        type="button"
                                        onClick={() => {
                                          if (action.key === "cancel" && pendingContext.contextTag === "activity") {
                                            setCancelConfirmContext({ contextId: pendingContext.id, title: pendingContext.title || CONTEXT_LABELS[pendingContext.contextTag] });
                                            setCancelConfirmNote("");
                                          } else if ((action.key as string) === "edit" && pendingContext.contextTag === "activity") {
                                            const existingStart = typeof pendingContext.metadata.start_at === "string" ? pendingContext.metadata.start_at.slice(0, 10) : "";
                                            const existingEnd = typeof pendingContext.metadata.end_at === "string" ? pendingContext.metadata.end_at.slice(0, 10) : "";
                                            const actType = typeof pendingContext.metadata.activity_type === "string" ? pendingContext.metadata.activity_type : "";
                                            setEditActivityContext({
                                              contextId: pendingContext.id,
                                              sourceId: pendingContext.sourceId,
                                              title: pendingContext.title || CONTEXT_LABELS[pendingContext.contextTag],
                                              activityType: actType,
                                              note: typeof pendingContext.metadata.note === "string" ? pendingContext.metadata.note : "",
                                              dateMode: existingStart ? "set" : "none",
                                              startAt: existingStart,
                                              endAt: existingEnd,
                                            });
                                          } else {
                                            void updateRequestContext(pendingContext.id, action.key as never);
                                          }
                                        }}
                                        disabled={Boolean(requestActionBusyId)}
                                        // Real buttons (36px tall): as bare words "Accept" / "Decline" were hard to hit on a phone.
                                        className={[
                                          "inline-flex min-h-[36px] items-center rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50",
                                          isAccept
                                            ? "border-emerald-300/40 bg-emerald-300/15 text-emerald-200 hover:bg-emerald-300/25"
                                            : isDecline
                                            ? "border-rose-300/30 bg-rose-300/10 text-rose-200 hover:bg-rose-300/20"
                                            : "border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.1]",
                                        ].join(" ")}
                                      >
                                        {busy ? "…" : action.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                <div
                  ref={setChatScrollNode}
                  className="cx-scroll h-full overflow-y-auto overscroll-y-contain p-4 space-y-3 sm:p-6 sm:space-y-4"
                  onClick={() => {
                    setOpenMessageMenuId(null);
                    setComposerEmojiOpen(false);
                  }}
                >
                  {threadLoading ? (
                    <div className="divide-y divide-white/[0.05] animate-pulse">
                      {[0, 1, 2, 3].map((i) => (
                        <div key={i} className="flex items-start justify-between gap-3 py-2.5">
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex items-center gap-2">
                              <div className="h-3 w-28 rounded bg-white/10" />
                              <div className="h-2.5 w-16 rounded bg-white/[0.06]" />
                            </div>
                            <div className="h-2.5 w-20 rounded bg-white/[0.05]" />
                          </div>
                          <div className="h-2.5 w-24 shrink-0 rounded bg-white/[0.06]" />
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {historicalThreadContexts.some((context) => context.contextTag !== "teacher_booking" && context.contextTag !== "service_inquiry") ? (
                    <div className="divide-y divide-white/[0.05]">
                        {historicalThreadContexts
                          .filter((context) => context.contextTag !== "teacher_booking" && context.contextTag !== "service_inquiry")
                          .map((context) => {
                          const metaLabel = describeContextMeta(context);
                          const note = asString(context.metadata.note).trim();
                          const tripJoinReasonRaw =
                            context.contextTag === "trip_join_request"
                              ? asString(context.metadata.trip_join_reason).trim() ||
                                asString(context.metadata.reason).trim()
                              : "";
                          const tripJoinReason = tripJoinReasonRaw ? tripJoinReasonLabel(tripJoinReasonRaw) : "";
                          const hostingReasonRaw =
                            context.contextTag === "hosting_request"
                              ? asString(context.metadata.reason).trim()
                              : "";
                          const hostingReason =
                            hostingReasonRaw && asString(context.metadata.request_type).trim() === "request_hosting"
                              ? travelIntentReasonLabel(hostingReasonRaw)
                              : hostingReasonRaw;
                          const noteIsDuplicateTripJoinReason = Boolean(
                            tripJoinReasonRaw &&
                              note &&
                              note.localeCompare(tripJoinReasonRaw, undefined, { sensitivity: "accent" }) === 0
                          );
                          const noteIsDuplicateHostingReason = Boolean(
                            hostingReasonRaw &&
                              note &&
                              note.localeCompare(hostingReasonRaw, undefined, { sensitivity: "accent" }) === 0
                          );
                          const loggedAt = formatActivityDateTime(context.updatedAt || context.createdAt);
                          const activityType = asString(context.metadata.activity_type);
                          const contextReferenceTag =
                            context.contextTag === "activity" && activityType
                              ? normalizeReferenceContext(activityType)
                              : null;
                          const canReferenceFromCard =
                            context.statusTag === "completed" &&
                            context.contextTag === "activity" &&
                            Boolean(contextReferenceTag);
                          const cardHasPrompt = Boolean(
                            canReferenceFromCard && contextReferenceTag && activeReferencePromptTag === contextReferenceTag
                          );
                          const cardAlreadySubmitted = Boolean(
                            canReferenceFromCard &&
                              contextReferenceTag &&
                              submittedReferenceState.contextTags.has(contextReferenceTag)
                          );
                          return (
                            <div
                              key={context.id}
                              className="py-2.5"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <p className="text-[12px] font-medium text-slate-300">{contextHistoryTitle(context)}</p>
                                    <span className="text-[10px] uppercase tracking-[0.08em] text-slate-600">
                                      {contextStatusLabel(context.statusTag, context.contextTag)}
                                    </span>
                                    {metaLabel ? <span className="text-[10px] text-slate-600">{metaLabel}</span> : null}
                                  </div>
                                  {tripJoinReason ? (
                                    <p className="mt-0.5 text-[11px] leading-5 text-slate-600">Reason: {tripJoinReason}</p>
                                  ) : null}
                                  {!tripJoinReason && hostingReason ? (
                                    <p className="mt-0.5 text-[11px] leading-5 text-slate-600">Reason: {hostingReason}</p>
                                  ) : null}
                                  {note && !noteIsDuplicateTripJoinReason && !noteIsDuplicateHostingReason ? (
                                    <p className="mt-0.5 text-[11px] leading-5 text-slate-600">Note: {note}</p>
                                  ) : null}
                                  {cardHasPrompt ? (
                                    <p className="mt-0.5 text-[11px] text-cyan-300/70">Reference available</p>
                                  ) : cardAlreadySubmitted ? (
                                    <p className="mt-0.5 text-[11px] text-slate-600">Reference submitted</p>
                                  ) : null}
                                </div>
                                {loggedAt ? <span className="shrink-0 text-[10px] text-slate-600">{loggedAt}</span> : null}
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  ) : null}
                  {activeReferencePrompt ? (
                    <div
                      className="flex items-center justify-between gap-4 rounded-xl px-3 py-2.5"
                      style={{ background: "linear-gradient(90deg, rgba(13,204,242,0.07) 0%, rgba(217,59,255,0.05) 100%)" }}
                    >
                      <p className="text-xs text-slate-400">
                        <span className="font-medium text-slate-200">{referenceContextLabel(activeReferencePrompt.contextTag)}</span>
                        {" "}completed {formatDateShort(activeReferencePrompt.dueAt)}
                        {activeReferencePrompt.expiresAt ? <span className="text-slate-500"> · expires {formatDateShort(activeReferencePrompt.expiresAt)}</span> : null}
                      </p>
                      <Link
                        href={meId ? `/profile/${encodeURIComponent(meId)}?view=social&tab=references&userId=${encodeURIComponent(activeReferencePrompt.peerUserId)}` : `/references?userId=${encodeURIComponent(activeReferencePrompt.peerUserId)}`}
                        className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-cyan-300/40 bg-cyan-300/10 px-4 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-300/20 hover:border-cyan-300/60 transition-all"
                      >
                        <span className="material-symbols-outlined text-[14px]" style={{ fontVariationSettings: "'FILL' 1" }}>rate_review</span>
                        Leave reference
                      </Link>
                    </div>
                  ) : hasSubmittedLatestCompletedActivityReference && latestCompletedActivityReferenceTag ? (
                    <div
                      className="flex items-center justify-between gap-4 rounded-xl px-3 py-2.5"
                      style={{ background: "linear-gradient(90deg, rgba(16,185,129,0.06) 0%, rgba(13,204,242,0.04) 100%)" }}
                    >
                      <p className="text-xs text-slate-500">
                        <span className="font-medium text-emerald-300/80">{referenceContextLabel(latestCompletedActivityReferenceTag)}</span>
                        {" "}reference submitted
                        {submittedReferenceState.latestSubmittedAt ? <span> {formatDateShort(submittedReferenceState.latestSubmittedAt)}</span> : null}
                      </p>
                      <Link
                        href={meId ? `/profile/${encodeURIComponent(meId)}?tab=references` : "/references"}
                        className="shrink-0 text-xs text-slate-500 hover:text-slate-300 transition-colors"
                      >
                        View →
                      </Link>
                    </div>
                  ) : null}
                  {activeMeta?.otherUserId && hasAcceptedNonConnectionContext && !hasAcceptedConnectionContext && !interactionBlocked ? (
                    <div
                      className="flex items-center justify-between gap-4 rounded-xl px-3 py-2.5"
                      style={{ background: "linear-gradient(90deg, rgba(13,204,242,0.07) 0%, rgba(13,204,242,0.03) 100%)" }}
                    >
                      <p className="text-xs text-slate-400">Chat is open. Connect to keep in touch.</p>
                      <Link
                        href={`/profile/${activeMeta.otherUserId}`}
                        className="shrink-0 text-xs font-semibold text-cyan-300 hover:text-cyan-100 transition-colors"
                      >
                        Connect →
                      </Link>
                    </div>
                  ) : null}
                  <DismissibleBanner message={threadInfo} tone="info" onDismiss={() => setThreadInfo(null)} />
                  <DismissibleBanner message={threadError} tone="error" onDismiss={() => setThreadError(null)} />
                  {threadStateBanner ? (
                    threadStateBanner.discrete ? (
                      <div className="px-1 py-0.5">
                        <p className="text-xs font-semibold text-white/40">{threadStateBanner.title} <span className="font-normal">— {threadStateBanner.body}</span></p>
                      </div>
                    ) : (() => {
                      const toneGradient =
                        threadStateBanner.tone.includes("fuchsia") ? "linear-gradient(90deg, rgba(217,59,255,0.08) 0%, rgba(217,59,255,0.03) 100%)" :
                        threadStateBanner.tone.includes("rose") ? "linear-gradient(90deg, rgba(244,63,94,0.08) 0%, rgba(244,63,94,0.03) 100%)" :
                        threadStateBanner.tone.includes("amber") ? "linear-gradient(90deg, rgba(251,191,36,0.08) 0%, rgba(251,191,36,0.03) 100%)" :
                        "linear-gradient(90deg, rgba(13,204,242,0.07) 0%, rgba(13,204,242,0.03) 100%)";
                      const toneText =
                        threadStateBanner.tone.includes("fuchsia") ? "text-fuchsia-200" :
                        threadStateBanner.tone.includes("rose") ? "text-rose-200" :
                        threadStateBanner.tone.includes("amber") ? "text-amber-200" :
                        "text-cyan-200";
                      return (
                        <div
                          className="flex items-center justify-between gap-4 rounded-xl px-3 py-2.5"
                          style={{ background: toneGradient }}
                        >
                          <div className="min-w-0">
                            <p className={`text-xs font-semibold ${toneText}`}>{threadStateBanner.title}</p>
                            <p className="mt-0.5 text-[11px] text-slate-500">{threadStateBanner.body}</p>
                          </div>
                          {threadStateBanner.ctaHref ? (
                            <Link
                              href={threadStateBanner.ctaHref}
                              className={`shrink-0 text-xs font-semibold ${toneText} hover:opacity-80 transition-opacity`}
                            >
                              {threadStateBanner.ctaLabel} →
                            </Link>
                          ) : threadStateBanner.ctaAction ? (
                            <button
                              type="button"
                              onClick={threadStateBanner.ctaAction}
                              className={`shrink-0 text-xs font-semibold ${toneText} hover:opacity-80 transition-opacity`}
                            >
                              {threadStateBanner.ctaLabel} →
                            </button>
                          ) : null}
                        </div>
                      );
                    })()
                  ) : null}
                  {activeServiceInquiryContext &&
                  viewerIsServiceInquiryRecipient &&
                  activeServiceInquiryContext.statusTag === "inquiry_followup_pending" ? (
                    <div className="flex flex-wrap items-center justify-end gap-4">
                      {activeServiceInquiryContext.statusTag === "inquiry_followup_pending" ? (
                        <button
                          type="button"
                          onClick={() => void convertServiceInquiryConversation()}
                          disabled={Boolean(requestActionBusyId)}
                          className="text-xs font-semibold text-emerald-300 transition-opacity hover:opacity-80 disabled:opacity-50"
                        >
                          {requestActionBusyId === `${activeServiceInquiryContext.id}:convert` ? "Activating…" : "Accept conversation"}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void declineServiceInquiryConversation()}
                        disabled={Boolean(requestActionBusyId)}
                        className="text-xs font-semibold text-rose-300 transition-opacity hover:opacity-80 disabled:opacity-50"
                      >
                        {requestActionBusyId === `${activeServiceInquiryContext.id}:decline` ? "Declining…" : "Decline inquiry"}
                      </button>
                    </div>
                  ) : null}
                  {!threadDbSupported && activeMeta.kind === "trip" ? (
                    <div className="rounded-xl border border-cyan-300/25 bg-cyan-300/10 p-3 text-sm text-cyan-50">
                      Trip chat needs thread migration enabled.
                    </div>
                  ) : null}
                  {!threadLoading && activeMessages.length === 0 ? (
                    activeMeta.kind === "event" ? (
                      <div className="py-12 text-center text-[#90cbcb] text-sm">No messages yet.</div>
                    ) : composerLockReason ? (
                      <div className="py-12 text-center text-[#90cbcb] text-sm">No messages yet.</div>
                    ) : (
                      <div className="py-10 space-y-4">
                        <div className="text-center text-[#90cbcb] text-sm">No messages yet. Start with a quick text:</div>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {QUICK_STARTERS.map((starter) => (
                            <button
                              key={starter}
                              type="button"
                              onClick={() => {
                                threadBodyRef.current = starter;
                                setThreadBodyLen(starter.length);
                                syncComposerLen(starter.length);
                                if (composerTextareaRef.current) composerTextareaRef.current.value = starter;
                              }}
                              className="rounded-full border border-white/15 bg-black/20 px-3 py-1.5 text-xs text-slate-200 hover:border-cyan-300/35 hover:text-cyan-100"
                            >
                              {starter}
                            </button>
                          ))}
                        </div>
                      </div>
                    )
                  ) : (
                    chatRows.map((row) => {
                      if (row.type === "day") {
                        return (
                          <div key={row.key} className="flex items-center justify-center py-2">
                            <span className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 text-[11px] font-semibold tracking-wide text-slate-300">
                              {row.label}
                            </span>
                          </div>
                        );
                      }

                      if (row.type === "unread") {
                        return (
                          <div key={row.key} className="flex items-center gap-3 py-1.5">
                            <div className="h-px flex-1 bg-cyan-300/20" />
                            <span className="rounded-full border border-cyan-300/35 bg-cyan-300/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-100">
                              Unread
                            </span>
                            <div className="h-px flex-1 bg-cyan-300/20" />
                          </div>
                        );
                      }

                      const message = row.message;
                      const mine = message.senderId === meId;
                      const showMenu = openMessageMenuId === message.id;
                      const showReportOption = Boolean(activeMeta.connectionId) && !mine;
                      const parsedMessage = parsedMessagesById[message.id] ?? parseReplyPayload(message.body);
                      const replyTarget = parsedMessage.replyToId ? messageById[parsedMessage.replyToId] ?? null : null;
                      const parsedReplyTarget = replyTarget ? parseReplyPayload(replyTarget.body) : null;
                      const isHighlightedTarget = highlightedMessageId === message.id;
                      const isConversationSearchMatch = conversationSearchMatchSet.has(message.id);
                      const isConversationSearchCurrent = currentConversationSearchMatchId === message.id;
                      const isMessagePinned = Boolean(activeThreadToken && (pinnedMessagesByThread[activeThreadToken] ?? []).some((item) => item.id === message.id));
                      const reactions = messageReactions[message.id] ?? [];
                      const showSeenByRecipient =
                        mine &&
                        activeMeta.kind === "direct" &&
                        Boolean(activePeerLastReadAt) &&
                        latestReadOutgoingMessageId === message.id;
                      const messageType = message.messageType ?? "text";
                      const messageContextTag = message.contextTag ?? activeMeta.contextTag ?? "regular_chat";
                      const messageStatusTag = message.statusTag ?? "active";

                      if (messageType !== "text") {
                        const teacherInquirySnapshot = parseTeacherInquiryShareSnapshot(message.metadata ?? {});
                        if (teacherInquirySnapshot) {
                          return (
                            <div
                              key={row.key}
                              ref={(node) => {
                                messageRefs.current[message.id] = node;
                              }}
                              className="mx-auto w-full max-w-3xl"
                            >
                              <TeacherInquiryCard snapshot={teacherInquirySnapshot} createdAt={message.createdAt} />
                            </div>
                          );
                        }

                        if (messageContextTag === "activity") {
                          const activityMeta = asRecord(message.metadata);
                          const activityTypeRaw = asString(activityMeta.activity_type);
                          const activityLabel = activityTypeRaw ? activityTypeLabel(activityTypeRaw) : "Activity";
                          const activityNote = asString(activityMeta.note).trim();
                          const activityWindow = formatActivityWindow(
                            asString(activityMeta.start_at) || undefined,
                            asString(activityMeta.end_at) || undefined
                          );
                          const actorLabel = mine ? "You" : activeMeta.title;
                          const statusLabel = STATUS_LABELS[messageStatusTag];
                          const summaryText =
                            messageStatusTag === "pending"
                              ? `${actorLabel} invited ${mine ? activeMeta.title : "you"} to ${activityLabel.toLowerCase()}.`
                              : messageStatusTag === "accepted"
                              ? `${activityLabel} accepted.`
                              : messageStatusTag === "declined"
                              ? `${activityLabel} declined.`
                              : messageStatusTag === "cancelled"
                              ? `${activityLabel} cancelled.`
                              : messageStatusTag === "completed"
                              ? `${activityLabel} completed.`
                              : parsedMessage.text;

                          return (
                            <div
                              key={row.key}
                              ref={(node) => {
                                messageRefs.current[message.id] = node;
                              }}
                              className="mx-auto w-full max-w-2xl"
                            >
                              <div className="overflow-hidden rounded-2xl border border-cyan-300/20 bg-[linear-gradient(145deg,rgba(10,29,34,0.72),rgba(32,12,37,0.42),rgba(14,17,23,0.94))]">
                                <div className="flex items-start gap-3 border-b border-white/10 px-4 py-3">
                                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-cyan-300/20 bg-[linear-gradient(135deg,rgba(0,245,255,0.12),rgba(255,0,255,0.10))] text-cyan-100">
                                    <span className="material-symbols-outlined text-[20px]">{activityTypeIcon(activityTypeRaw)}</span>
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <p className="text-base font-semibold text-white">{activityLabel}</p>
                                      <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] ${statusToneClasses(messageStatusTag)}`}>
                                        {statusLabel}
                                      </span>
                                    </div>
                                    <p className="mt-1 text-sm text-slate-300">{summaryText}</p>
                                  </div>
                                  <span className="text-[11px] text-slate-400">{formatTime(message.createdAt)}</span>
                                </div>
                                <div className="space-y-3 px-4 py-3">
                                  <div className="flex flex-wrap gap-2">
                                    <span className="inline-flex items-center rounded-full border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-200">
                                      {referenceContextLabel(activityTypeRaw || "collaborate")}
                                    </span>
                                    <span className="inline-flex items-center rounded-full border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-300">
                                      {activityWindow}
                                    </span>
                                  </div>
                                  {activityNote ? (
                                    <div className="rounded-xl border border-white/10 bg-black/20 px-3 py-2.5">
                                      <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-white/45">Note</p>
                                      <p className="mt-1.5 text-sm leading-6 text-slate-200">{activityNote}</p>
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          );
                        }

                        if (messageContextTag === "teacher_booking") {
                          const bMsgMeta = asRecord(message.metadata);
                          const bMsgBookingId = asString(bMsgMeta.booking_id);
                          const bCtx = bMsgBookingId
                            ? (activeDbThreadId ? threadContextsByDbId[activeDbThreadId] ?? [] : []).find(
                                (ctx) => ctx.sourceTable === "teacher_session_bookings" && ctx.sourceId === bMsgBookingId
                              ) ?? null
                            : null;
                          const bmeta: Record<string, unknown> = {
                            ...(bCtx?.metadata ?? {}),
                            ...(bCtx?.recipientId ? { teacher_id: bCtx.recipientId } : {}),
                            ...(bCtx?.requesterId ? { student_id: bCtx.requesterId } : {}),
                            ...Object.fromEntries(Object.entries(bMsgMeta).filter(([, v]) => v !== null && v !== "")),
                          };
                          const bDate = asString(bmeta.session_date || bmeta.booking_date);
                          const bTime = asString(bmeta.session_time || bmeta.booking_time);
                          const bDuration = typeof bmeta.duration_min === "number" ? bmeta.duration_min : null;
                          const bEnd = (() => {
                            if (!bTime || !bDuration) return "";
                            const [hh, mm] = bTime.split(":").map(Number);
                            if (!Number.isFinite(hh) || !Number.isFinite(mm)) return "";
                            const total = hh * 60 + mm + bDuration;
                            return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
                          })();
                          const bBodyText = (parsedMessagesById[message.id] ?? parseReplyPayload(message.body)).text;
                          const bNote = asString(bmeta.note);
                          const bService = asString(bmeta.service_type);
                          const bTeacherId = asString(bmeta.teacher_id);
                          const bStudentId = asString(bmeta.student_id);
                          const bBookingId = asString(bmeta.booking_id);
                          const isTeacher = meId === bTeacherId;
                          const isStudent = meId === bStudentId;
                          const isLatestCard = bBookingId ? latestBookingMessageId[bBookingId] === message.id : false;
                          // A pending request whose date has passed can't be answered any more.
                          const bIsPast = Boolean(bDate) && bDate.slice(0, 10) < new Date().toLocaleDateString("en-CA");
                          const currentStatus: ThreadStatusTag = (bBookingId ? latestBookingStatus[bBookingId] : undefined) ?? messageStatusTag;
                          const shownStatus: ThreadStatusTag = currentStatus === "pending" && bIsPast ? "expired" : currentStatus;
                          const statusLabel = STATUS_LABELS[shownStatus];
                          const statusColor =
                            shownStatus === "accepted" ? "text-emerald-300" :
                            shownStatus === "declined" || shownStatus === "cancelled" ? "text-rose-300" :
                            shownStatus === "expired" ? "text-white/40" :
                            "text-amber-300";
                          // "Declined" / "cancelled" updates: one quiet line. As full cards they repeated the request card
                          // right above them, which already shows the new status.
                          if ((messageStatusTag === "declined" || messageStatusTag === "cancelled") && bBodyText) {
                            return (
                              <div key={row.key} ref={(node) => { messageRefs.current[message.id] = node; }} className="flex justify-center px-2">
                                <p className="rounded-full bg-white/[0.04] px-3 py-1.5 text-center text-[11px] leading-snug text-white/45">
                                  {bBodyText} <span className="text-white/25">· {formatTime(message.createdAt)}</span>
                                </p>
                              </div>
                            );
                          }
                          // "Accepted" update: one line too (plus Cancel session on the newest one). As a full card it
                          // repeated the request card above it, which already says Accepted, and read like a double booking.
                          if (messageStatusTag === "accepted" && bBodyText) {
                            return (
                              <div key={row.key} ref={(node) => { messageRefs.current[message.id] = node; }} className="flex flex-col items-center gap-2 px-2">
                                <p className="rounded-full bg-emerald-400/[0.08] px-3 py-1.5 text-center text-[11px] leading-snug text-emerald-100/75">
                                  {bBodyText} <span className="text-white/30">· {formatTime(message.createdAt)}</span>
                                </p>
                                {!bIsPast && (isTeacher || isStudent) && bBookingId && isLatestCard ? (
                                  <button type="button"
                                    disabled={bookingCardBusyId === bBookingId}
                                    onClick={() => void runBookingCardAction(bBookingId, "cancel")}
                                    className="inline-flex min-h-[36px] items-center rounded-full border border-rose-400/30 bg-rose-400/[0.07] px-4 text-xs font-semibold text-rose-300 hover:bg-rose-400/15 disabled:opacity-60">
                                    {bookingCancelConfirmId === bBookingId ? "Tap again to cancel the session" : "Cancel session"}
                                  </button>
                                ) : null}
                              </div>
                            );
                          }
                          return (
                            <div key={row.key} ref={(node) => { messageRefs.current[message.id] = node; }} className="mx-auto w-full max-w-lg">
                              <div className="relative overflow-hidden rounded-2xl border border-violet-400/20 bg-[#1a1025] p-4">
                                <div className="absolute inset-x-0 top-0 h-[2px]" style={{ background: "linear-gradient(90deg,#a855f7,#ec4899)" }} />
                                <div className="mb-3 flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.15em] text-violet-300">
                                    <span className="material-symbols-outlined text-[13px]">event_available</span>
                                    Private class booking
                                  </span>
                                  <span className={`text-[10px] font-bold uppercase tracking-[0.12em] ${statusColor}`}>{statusLabel}</span>
                                </div>
                                <div className="space-y-1 text-sm text-white/80">
                                  {bService && <p className="font-semibold text-white capitalize">{bService.replace(/_/g, " ")}</p>}
                                  {bDate ? (
                                    <p className="flex items-center gap-1.5 text-white/70">
                                      <span className="material-symbols-outlined text-[13px]">calendar_month</span>
                                      {formatBookingShortDate(bDate)}
                                      {bTime ? ` · ${bTime.slice(0, 5)}${bEnd ? `–${bEnd}` : ""}` : ""}
                                    </p>
                                  ) : bBodyText ? (
                                    <p className="text-white/70">{bBodyText}</p>
                                  ) : null}
                                  {bDate && messageStatusTag !== "pending" && bBodyText ? (
                                    <p className="text-xs text-white/45">{bBodyText}</p>
                                  ) : null}
                                  {bNote && <p className="mt-1 text-xs text-white/40 line-clamp-2">{bNote}</p>}
                                </div>
                                {/* Pending: Accept / Decline / Cancel live in the pinned bar at the top of the chat (one place, always visible). */}
                                {messageStatusTag === "accepted" && !bIsPast && (isTeacher || isStudent) && bBookingId && isLatestCard && (
                                  <div className="mt-4">
                                    <button type="button"
                                      disabled={bookingCardBusyId === bBookingId}
                                      onClick={() => void runBookingCardAction(bBookingId, "cancel")}
                                      className="w-full rounded-xl border border-rose-400/30 bg-rose-400/[0.07] px-4 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-400/15 disabled:opacity-60">
                                      {bookingCancelConfirmId === bBookingId ? "Tap again to cancel the session" : "Cancel session"}
                                    </button>
                                  </div>
                                )}
                                <p className="mt-3 text-right text-[10px] text-white/25">{formatTime(message.createdAt)}</p>
                              </div>
                            </div>
                          );
                        }

                        // The card's own status is a snapshot from when it was posted; show where the request is NOW
                        // (an answered info request kept saying "Pending").
                        const cardMeta = asRecord(message.metadata);
                        const cardSourceId = asString(cardMeta.service_inquiry_id || cardMeta.booking_id || cardMeta.request_id);
                        const cardContext = cardSourceId
                          ? activeThreadContexts.find((ctx) => ctx.sourceId === cardSourceId && ctx.contextTag === messageContextTag) ?? null
                          : null;
                        const cardStatus: ThreadStatusTag =
                          messageType === "request" && cardContext?.statusTag ? cardContext.statusTag : messageStatusTag;
                        const sentByMe = Boolean(meId) && message.senderId === meId;
                        const timelineAction =
                          messageType === "request"
                            ? messageStatusTag === "pending"
                              ? "request_created"
                              : messageStatusTag === "accepted"
                              ? "request_accepted"
                              : messageStatusTag === "declined"
                              ? "request_declined"
                              : messageStatusTag === "cancelled"
                              ? "request_cancelled"
                              : "request_updated"
                            : "system_event";

                        return (
                          <div
                            key={row.key}
                            ref={(node) => {
                              messageRefs.current[message.id] = node;
                            }}
                            className="mx-auto w-full max-w-2xl"
                          >
                            <div className="rounded-xl border border-white/15 bg-white/[0.03] px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center rounded-full border border-white/20 bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-200">
                                  {timelineAction === "request_created" && !sentByMe ? "Request received" : TIMELINE_ACTION_LABELS[timelineAction] ?? "Update"}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] ${contextToneClasses(messageContextTag)}`}
                                >
                                  {CONTEXT_LABELS[messageContextTag]}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] ${statusToneClasses(cardStatus)}`}
                                >
                                  {contextStatusLabel(cardStatus, messageContextTag)}
                                </span>
                                <span className="ml-auto text-[10px] text-slate-400">{formatTime(message.createdAt)}</span>
                              </div>
                              <p className="mt-1.5 text-sm text-slate-200">{parsedMessage.text}</p>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={row.key}
                          ref={(node) => {
                            messageRefs.current[message.id] = node;
                          }}
                          className={`group relative flex items-end gap-2 w-full ${mine ? "justify-end" : ""}`}
                        >
                          {!mine ? (
                            activeMeta.avatarUrl ? (
                              <div className="relative mb-1 h-9 w-9 shrink-0 overflow-hidden rounded-full border border-white/10 bg-[#223838]">
                                <Image
                                  src={activeMeta.avatarUrl}
                                  alt={activeMeta.title}
                                  fill
                                  sizes="36px"
                                  loader={remoteImageLoader}
                                  unoptimized
                                  className="object-cover"
                                />
                              </div>
                            ) : (
                              <div className="w-9 h-9 rounded-full bg-[#224949] shrink-0 mb-1 flex items-center justify-center text-cyan-100/80">
                                <span className="material-symbols-outlined" style={{ fontSize: 14 }}>
                                  person
                                </span>
                              </div>
                            )
                          ) : null}

                          <div
                            className={`relative flex max-w-[82%] flex-col gap-1 sm:max-w-[74%] md:max-w-[66%] ${mine ? "items-end" : "items-start"}`}
                            onPointerDown={(event) => onMessagePointerDown(message.id, event)}
                            onPointerMove={(event) => onMessagePointerMove(message.id, event)}
                            onPointerUp={(event) => onMessagePointerUp(message, event)}
                            onPointerCancel={() => {
                              swipeGestureRef.current = null;
                            }}
                          >
                            {replyTarget ? (
                              <button
                                type="button"
                                onClick={() => focusMessageTarget(replyTarget.id)}
                                onMouseEnter={() => setHighlightedMessageId(replyTarget.id)}
                                onMouseLeave={() =>
                                  setHighlightedMessageId((prev) => (prev === replyTarget.id ? null : prev))
                                }
                                className={[
                                  "max-w-full rounded-xl border px-2.5 py-1 text-left text-[11px] transition-colors",
                                  mine
                                    ? "border-cyan-300/35 bg-cyan-300/10 text-cyan-100 hover:bg-cyan-300/15"
                                    : "border-white/15 bg-white/[0.03] text-slate-200 hover:bg-white/[0.06]",
                                ].join(" ")}
                                title="Jump to replied message"
                              >
                                <span className="block font-semibold text-[10px] uppercase tracking-wide opacity-80">
                                  Reply to {replyTarget.senderId === meId ? "you" : activeMeta?.title ?? "member"}
                                </span>
                                <span className="mt-0.5 block truncate">
                                  {toSingleLineText(parsedReplyTarget?.text ?? replyTarget.body, 84)}
                                </span>
                              </button>
                            ) : null}

                            {(() => {
                              const parsed = parsedMessagesById[message.id] ?? parseReplyPayload(message.body);
                              const pt = parsed.postTag;
                              const ptLabels: Record<string, string> = { update: "📣 Update", announcement: "🎉 Announcement", ticket: "🎟 Tickets", reminder: "⏰ Reminder" };
                              return pt && ptLabels[pt] ? (
                                <span className={`mb-0.5 rounded-full border border-cyan-400/20 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-300 ${mine ? "self-end" : "self-start"}`}>
                                  {ptLabels[pt]}
                                </span>
                              ) : null;
                            })()}
                            <div className={`flex w-full items-center gap-1 ${mine ? "justify-end" : "justify-start"}`}>
                              <div
                                className={[
                                  "inline-flex w-fit max-w-full px-2.5 py-1 rounded-2xl text-[13px] leading-snug transition-shadow",
                                  mine
                                    ? "bg-[#0df2f2] text-[#102323] rounded-br-none font-medium"
                                    : "bg-[#224949] text-white rounded-bl-none",
                                  isHighlightedTarget || isConversationSearchCurrent
                                    ? "ring-2 ring-cyan-300/70 shadow-[0_0_0_4px_rgba(34,211,238,0.12)]"
                                    : isConversationSearchMatch
                                    ? "ring-1 ring-cyan-300/35"
                                    : "",
                                ].join(" ")}
                              >
                                {renderHighlightedMessageText(parsedMessage.text, conversationSearchQuery, isConversationSearchCurrent)}
                              </div>
                              <div className={`relative flex items-center ${mine ? "order-first" : ""}`}>
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
                                    setMessageMenuAnchor({ x: rect.left + rect.width / 2, y: rect.top, bottom: rect.bottom });
                                    setOpenMessageMenuId((prev) => (prev === message.id ? null : message.id));
                                  }}
                                  className="px-1 text-white/25 transition-colors hover:text-white/60"
                                  aria-label="Message actions"
                                >
                                  <span className="material-symbols-outlined" style={{ fontSize: 16, lineHeight: 1 }}>
                                    more_horiz
                                  </span>
                                </button>

                                {showMenu && messageMenuAnchor ? (
                                  <div
                                    // Above the button when it fits below the chat header, otherwise below it.
                                    ref={(node) => {
                                      if (!node) return;
                                      const height = node.offsetHeight;
                                      const above = messageMenuAnchor.y - 8 - height;
                                      const top =
                                        above >= 72 ? above : Math.min(messageMenuAnchor.bottom + 8, window.innerHeight - height - 8);
                                      node.style.top = `${Math.max(8, top)}px`;
                                      node.style.transform = "none";
                                    }}
                                    className="fixed z-[140] w-44 rounded-xl border border-white/10 bg-[#0b1015] px-2 py-2 shadow-[0_18px_48px_rgba(0,0,0,0.48)]"
                                    style={{
                                      top: Math.max(8, messageMenuAnchor.y - 8),
                                      left: Math.min(
                                        Math.max(8, messageMenuAnchor.x - 88),
                                        (typeof window !== "undefined" ? window.innerWidth : 375) - 184
                                      ),
                                      transform: "translateY(-100%)",
                                    }}
                                    onClick={(event) => event.stopPropagation()}
                                  >
                                    <div className="px-1 pb-1">
                                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">React</p>
                                      <div className="flex flex-wrap items-center gap-1">
                                        {QUICK_REACTIONS.map((emoji) => (
                                          <button
                                            key={`${message.id}-${emoji}-menu`}
                                            type="button"
                                            disabled={message.localOnly}
                                            onClick={() => {
                                              void toggleMessageReaction(message, emoji);
                                              setOpenMessageMenuId(null);
                                            }}
                                            className={`rounded-full px-1.5 py-1 text-sm disabled:opacity-40 ${
                                              reactions.some((item) => item.emoji === emoji && item.mine) ? "bg-white/10" : "hover:bg-white/10"
                                            }`}
                                            title={
                                              reactions.some((item) => item.emoji === emoji && item.mine) ? `Remove ${emoji}` : `Add ${emoji}`
                                            }
                                          >
                                            {emoji}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                    <div className="my-1 h-px bg-white/10" />
                                    {(activeMeta.kind === "connection" || activeMeta.kind === "direct") ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          togglePinnedMessage(message, parsedMessage.text);
                                          setOpenMessageMenuId(null);
                                        }}
                                        className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[13px] text-slate-200 transition-colors hover:text-cyan-100"
                                      >
                                        <span className="material-symbols-outlined text-sm">
                                          {isMessagePinned ? "keep_off" : "push_pin"}
                                        </span>
                                        {isMessagePinned ? "Unpin message" : "Pin message"}
                                      </button>
                                    ) : null}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void copyMessageBody(parsedMessage.text);
                                        setOpenMessageMenuId(null);
                                      }}
                                      className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[13px] text-slate-200 transition-colors hover:text-cyan-100"
                                    >
                                      <span className="material-symbols-outlined text-sm">content_copy</span>
                                      Copy
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReplyTo({
                                          id: message.id,
                                          senderId: message.senderId,
                                          body: parsedMessage.text,
                                          createdAt: message.createdAt,
                                        });
                                        setOpenMessageMenuId(null);
                                      }}
                                      className="mt-0.5 flex w-full items-center gap-2 px-2 py-1.5 text-left text-[13px] text-slate-200 transition-colors hover:text-cyan-100"
                                    >
                                      <span className="material-symbols-outlined text-sm">reply</span>
                                      Reply
                                    </button>
                                    {mine ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setMessageToDelete(message);
                                          setOpenMessageMenuId(null);
                                        }}
                                        className="mt-0.5 flex w-full items-center gap-2 px-2 py-1.5 text-left text-[13px] text-rose-200 transition-colors hover:text-rose-100"
                                      >
                                        <span className="material-symbols-outlined text-sm">delete</span>
                                        Delete
                                      </button>
                                    ) : null}
                                    {showReportOption ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          openReportFromMessage(message.id);
                                          setOpenMessageMenuId(null);
                                        }}
                                        className="mt-0.5 flex w-full items-center gap-2 px-2 py-1.5 text-left text-[13px] text-rose-200 transition-colors hover:text-rose-100"
                                      >
                                        <span className="material-symbols-outlined text-sm">flag</span>
                                        Report
                                      </button>
                                    ) : null}
                                  </div>
                                ) : null}
                              </div>
                            </div>

                            {reactions.length > 0 ? (
                              <div className={`mt-1 flex flex-wrap gap-1 ${mine ? "justify-end" : "justify-start"}`}>
                                {reactions.map((emoji) => (
                                  <button
                                    key={`${message.id}-${emoji.emoji}`}
                                    type="button"
                                    onClick={() => {
                                      void toggleMessageReaction(message, emoji.emoji);
                                    }}
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] hover:border-cyan-300/35 ${
                                      emoji.mine ? "border-cyan-300/45 bg-cyan-300/15 text-cyan-50" : "border-white/20 bg-black/25"
                                    }`}
                                    title={emoji.mine ? "Remove your reaction" : "Toggle reaction"}
                                  >
                                    <span>{emoji.emoji}</span>
                                    {emoji.count > 1 ? <span className="text-[10px] font-semibold">{emoji.count}</span> : null}
                                  </button>
                                ))}
                              </div>
                            ) : null}

                            <div className={`flex items-center gap-2 ${mine ? "justify-end" : "justify-start"}`}>
                              <span className="text-[10px] text-slate-400">{formatTime(message.createdAt)}</span>
                              {mine && message.status === "sending" ? (
                                <span className="text-[10px] text-cyan-100/90" title="Sending">
                                  Sending…
                                </span>
                              ) : null}
                              {mine && message.status === "failed" ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const failedParsed = parseReplyPayload(message.body);
                                    if (failedParsed.replyToId && messageById[failedParsed.replyToId]) {
                                      const target = messageById[failedParsed.replyToId];
                                      const targetParsed = parseReplyPayload(target.body);
                                      setReplyTo({
                                        id: target.id,
                                        senderId: target.senderId,
                                        body: targetParsed.text,
                                        createdAt: target.createdAt,
                                      });
                                    }
                                    setThreadBody(failedParsed.text);
                                    threadBodyRef.current = failedParsed.text;
                                    setThreadBodyLen(failedParsed.text.length);
                                    syncComposerLen(failedParsed.text.length);
                                    if (composerTextareaRef.current) composerTextareaRef.current.value = failedParsed.text;
                                    setActiveMessages((prev) => prev.filter((item) => item.id !== message.id));
                                  }}
                                  className="text-[10px] text-rose-200 hover:text-rose-100 underline underline-offset-2"
                                  title="Failed to send. Click to retry"
                                >
                                  Retry
                                </button>
                              ) : null}
                              {mine && message.status === "failed" && failedSendReasons[message.id] ? (
                                <span className="max-w-[220px] text-right text-[10px] leading-snug text-rose-200/90">
                                  {failedSendReasons[message.id]}
                                </span>
                              ) : null}
                              {mine && message.status !== "sending" && message.status !== "failed" ? (
                                (() => {
                                  const peerReadTime = toTime(activePeerLastReadAt);
                                  const isRead =
                                    activeMeta.kind === "direct" &&
                                    peerReadTime > 0 &&
                                    toTime(message.createdAt) > 0 &&
                                    toTime(message.createdAt) <= peerReadTime;
                                  const isDelivered = !message.localOnly;

                                  if (!isDelivered) {
                                    return (
                                      <span
                                        className="material-symbols-outlined text-slate-400"
                                        style={{ fontSize: 13 }}
                                        title="Sent"
                                        aria-label="Sent"
                                      >
                                        done
                                      </span>
                                    );
                                  }

                                  return (
                                    <span
                                      className={`material-symbols-outlined ${isRead ? "text-[#0df2f2]" : "text-slate-400"}`}
                                      style={{ fontSize: 14 }}
                                      title={isRead ? "Read" : "Delivered"}
                                      aria-label={isRead ? "Read" : "Delivered"}
                                    >
                                      done_all
                                    </span>
                                  );
                                })()
                              ) : null}
                            </div>

                            {showSeenByRecipient ? (
                              <div
                                className={`mt-0.5 flex items-center gap-1.5 text-[10px] ${mine ? "justify-end text-cyan-100/85" : "justify-start text-slate-400"}`}
                                title={`Seen by ${activeMeta.title}${activePeerLastReadAt ? ` at ${formatTime(activePeerLastReadAt)}` : ""}`}
                              >
                                <div className="relative h-4 w-4 overflow-hidden rounded-full border border-cyan-300/30 bg-[#204242]">
                                  {activeMeta.avatarUrl ? (
                                    <Image
                                      src={activeMeta.avatarUrl}
                                      alt={activeMeta.title}
                                      fill
                                      sizes="16px"
                                      loader={remoteImageLoader}
                                      unoptimized
                                      className="object-cover"
                                    />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center text-[9px] text-cyan-100/90">
                                      <span className="material-symbols-outlined" style={{ fontSize: 10 }}>
                                        person
                                      </span>
                                    </div>
                                  )}
                                </div>
                                <span>Seen{activePeerLastReadAt ? ` • ${formatTime(activePeerLastReadAt)}` : ""}</span>
                              </div>
                            ) : null}

                          </div>

                          {mine ? (
                            meAvatarUrl ? (
                              <div className="relative mb-1 h-9 w-9 shrink-0 overflow-hidden rounded-full border border-white/10 bg-[#223838]">
                                <Image
                                  src={meAvatarUrl}
                                  alt="You"
                                  fill
                                  sizes="36px"
                                  loader={remoteImageLoader}
                                  unoptimized
                                  className="object-cover"
                                />
                              </div>
                            ) : (
                              <div className="w-9 h-9 rounded-full bg-[#224949] shrink-0 mb-1 flex items-center justify-center text-cyan-100/80">
                                <span className="material-symbols-outlined" style={{ fontSize: 14 }}>
                                  person
                                </span>
                              </div>
                            )
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>

                {showJumpToLatest ? (
                  <button
                    type="button"
                    onClick={() => scrollToLatest(true)}
                    className="absolute bottom-4 right-4 rounded-full border border-cyan-300/35 bg-[#0d2324]/95 px-4 py-2 text-xs font-semibold text-cyan-100 shadow-[0_10px_25px_rgba(0,0,0,0.35)] hover:bg-[#123133] sm:right-6"
                  >
                    Jump to latest
                  </button>
                ) : null}
              </div>

                {(activeMeta?.kind !== "event" || (activeMeta?.canPostToEventThread && !showReadOnlyBroadcastFooter)) ? (
                <footer className="shrink-0 border-t border-white/10 bg-[linear-gradient(180deg,rgba(14,15,19,0.98),rgba(10,11,14,0.98))] p-2 pb-3 sm:p-3 sm:pb-3 md:pb-3">
                {replyTo ? (
                  <div className="mx-auto mb-2 max-w-4xl rounded-xl border border-cyan-300/25 bg-cyan-300/10 px-3 py-2 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wider font-semibold text-cyan-100/90">
                        Replying to {replyTo.senderId === meId ? "you" : activeMeta?.title ?? "message"}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-cyan-50/90">{replyTo.body.replace(/\s+/g, " ").trim()}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      className="shrink-0 rounded-full border border-white/20 p-1 text-slate-200 hover:border-cyan-300/35 hover:text-cyan-100"
                      aria-label="Cancel reply"
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: 16 }}>
                        close
                      </span>
                    </button>
                  </div>
                ) : null}
                {showReadOnlyBroadcastFooter ? (
                  <div className="mx-auto max-w-4xl rounded-[22px] border border-white/10 bg-white/[0.03] px-4 py-3">
                    <p className="text-center text-[11px] uppercase tracking-[0.16em] text-cyan-300/70">
                      Group settings
                    </p>
                    <p className="mt-1 text-center text-sm text-slate-300">
                      {composerLockReason}
                    </p>
                  </div>
                ) : showChatFooterCta && chatFooterCta ? (
                  <div className="mx-auto max-w-4xl pb-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (chatFooterCta.state === "request_connect") {
                          openConnectRequestFromThread();
                          return;
                        }
                        if (chatFooterCta.state === "first_message_request") {
                          setShowFirstMessageModal(true);
                          return;
                        }
                        if (chatFooterCta.state === "start_conversation") {
                          setShowActivateConfirm(true);
                        }
                      }}
                      disabled={chatFooterCta.disabled}
                      className={`inline-flex min-h-12 w-full items-center justify-center rounded-full px-4 text-sm font-semibold transition ${
                        chatFooterCta.disabled
                          ? "cursor-not-allowed border border-white/10 bg-white/[0.04] text-white/45"
                          : "bg-[linear-gradient(135deg,#0df2f2,#d93bff)] text-[#041316] shadow-[0_14px_28px_rgba(13,242,242,0.18)] hover:brightness-105"
                      }`}
                    >
                      {chatFooterCta.label}
                    </button>
                    <p className={`mt-2 text-center text-[11px] ${chatFooterCta.disabled ? "text-slate-400" : "text-[#90cbcb]"}`}>
                      {chatFooterCta.helper}
                    </p>
                  </div>
                ) : showEventHostComposer ? (
                  /* Premium event host composer – dropdown tag + input + post */
                  <div className="mx-auto w-full max-w-4xl">
                    <div className="flex items-center gap-2">
                      <div className="relative shrink-0" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setEventPostTagOpen(false); }}>
                        <button
                          type="button"
                          onClick={() => setEventPostTagOpen((o) => !o)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2 text-[12px] font-medium text-cyan-200 transition hover:bg-white/[0.08]"
                        >
                          <span>{eventPostTag === "update" ? "📣" : eventPostTag === "announcement" ? "🎉" : eventPostTag === "ticket" ? "🎟" : "⏰"}</span>
                          <span className="text-white/80">{eventPostTag === "update" ? "Update" : eventPostTag === "announcement" ? "Announcement" : eventPostTag === "ticket" ? "Tickets" : "Reminder"}</span>
                          <span className="material-symbols-outlined text-white/30" style={{ fontSize: 13 }}>expand_more</span>
                        </button>
                        {eventPostTagOpen && (
                          <div className="absolute bottom-full left-0 mb-1.5 z-50 min-w-[160px] overflow-hidden rounded-xl border border-white/10 bg-[#111318] shadow-xl">
                            {([
                              { key: "update" as const, label: "📣 Update" },
                              { key: "announcement" as const, label: "🎉 Announcement" },
                              { key: "ticket" as const, label: "🎟 Tickets" },
                              { key: "reminder" as const, label: "⏰ Reminder" },
                            ]).map((tag) => (
                              <button
                                key={tag.key}
                                type="button"
                                onMouseDown={(e) => { e.preventDefault(); setEventPostTag(tag.key); setEventPostTagOpen(false); }}
                                className={`flex w-full items-center gap-2 px-3 py-2 text-[12px] transition hover:bg-white/[0.06] ${eventPostTag === tag.key ? "text-cyan-200" : "text-slate-300"}`}
                              >
                                {tag.label}
                                {eventPostTag === tag.key && <span className="material-symbols-outlined ml-auto text-cyan-400" style={{ fontSize: 14 }}>check</span>}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="relative flex-1">
                        <input
                          ref={composerTextareaRef as unknown as React.RefObject<HTMLInputElement>}
                          type="text"
                          defaultValue={threadBody}
                          onChange={(e) => {
                            const val = e.target.value.slice(0, 600);
                            e.target.value = val;
                            threadBodyRef.current = val;
                            syncComposerLen(val.length);
                            // React skips clicks on a button whose disabled prop is true, so the prop must follow too.
                            setThreadBodyLen((prev) => ((prev === 0) === (val.length === 0) ? prev : val.length));
                            sendTypingPing();
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              if (!sending) void sendActiveMessage();
                            }
                          }}
                          placeholder="Share an update, ticket link, schedule change…"
                          className="w-full rounded-xl border border-white/10 bg-white/[0.03] py-2 pl-3 pr-12 text-sm text-white placeholder-slate-500 focus:border-cyan-400/40 focus:outline-none"
                        />
                        <span ref={counterRef} className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-600">0/600</span>
                      </div>
                      <button
                        ref={postBtnEventRef}
                        type="button"
                        onClick={() => void sendActiveMessage()}
                        disabled={sending || threadBodyLen === 0}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[linear-gradient(90deg,#00F5FF_0%,#FF00FF_100%)] px-4 py-2 text-sm font-bold text-[#071116] disabled:opacity-40"
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: 14 }}>send</span>
                        {sending ? "…" : "Post"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex w-full flex-col gap-0">
                    <div className="mx-auto flex w-full max-w-4xl items-end gap-2">
                      <div className="relative mb-1 shrink-0">
                        <button
                          type="button"
                          disabled={composerDisabled}
                          onClick={() => setComposerEmojiOpen((prev) => !prev)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/25 text-slate-300 transition-colors hover:border-cyan-300/35 hover:text-cyan-100 disabled:opacity-50"
                          aria-label="Open emoji picker"
                        >
                          <span className="material-symbols-outlined" style={{ fontSize: 17 }}>
                            sentiment_satisfied
                          </span>
                        </button>
                        {composerEmojiOpen ? (
                          <div className="absolute left-0 bottom-11 z-[80] w-44 rounded-xl border border-white/10 bg-[#101616] p-2 shadow-xl">
                            <div className="grid grid-cols-4 gap-1">
                              {QUICK_EMOJIS.map((emoji) => (
                                <button
                                  key={`composer-${emoji}`}
                                  type="button"
                                  onClick={() => {
                                    const prev = threadBodyRef.current;
                                    const next = `${prev}${prev && !prev.endsWith(" ") ? " " : ""}${emoji}`;
                                    threadBodyRef.current = next;
                                    setThreadBodyLen(next.length);
                                    syncComposerLen(next.length);
                                    if (composerTextareaRef.current) composerTextareaRef.current.value = next;
                                    setComposerEmojiOpen(false);
                                  }}
                                  className="rounded-lg px-1 py-1.5 text-lg transition-colors hover:bg-white/10"
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </div>
                      <div className="relative flex flex-1 items-center gap-1.5 rounded-full border border-slate-700/90 bg-black/35 pl-3 pr-1.5 py-1 sm:py-1.5">
                        <textarea
                          ref={composerTextareaRef}
                          className="flex-1 resize-none border-none bg-transparent px-2 py-1.5 text-sm leading-5 text-white placeholder-slate-500 focus:ring-0 max-h-28"
                          placeholder={
                            composerLockReason
                              ? composerLockReason
                              : monthlyLimitReachedForStart
                              ? paidUpgradeHint("Upgrade to activate more conversations.")
                              : concurrentLimitReachedForStart
                              ? "Archive one active conversation to continue."
                              : "Type a message..."
                          }
                          rows={1}
                          maxLength={2000}
                          enterKeyHint="send"
                          disabled={composerDisabled}
                          defaultValue={threadBody}
                          onChange={(e) => {
                            const val = e.target.value.slice(0, 2000);
                            e.target.value = val;
                            threadBodyRef.current = val;
                            syncComposerLen(val.length);
                            // React skips clicks on a button whose disabled prop is true, so the prop must follow too.
                            setThreadBodyLen((prev) => ((prev === 0) === (val.length === 0) ? prev : val.length));
                            sendTypingPing();
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              if (!sending) void sendActiveMessage();
                            }
                          }}
                        />
                        <button aria-label="Send"
                          ref={postBtnRef}
                          type="button"
                          onClick={() => void sendActiveMessage()}
                          disabled={sending || composerDisabled || threadBodyLen === 0}
                          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0df2f2] text-[#052328] transition-colors hover:bg-[#0be0e0] disabled:cursor-not-allowed disabled:opacity-50 sm:h-10 sm:w-10"
                        >
                          <span className="material-symbols-outlined" style={{ fontSize: 17 }}>
                            send
                          </span>
                        </button>
                      </div>
                    </div>
                    <div className="mx-auto mt-1 max-w-4xl min-h-[14px] text-center sm:mt-1.5">
                      {composerLockReason ? (
                        <p className="hidden text-[10px] text-slate-300/85">
                          {composerLockReason}
                        </p>
                      ) : monthlyLimitReachedForStart ? (
                        <p className="hidden text-[10px] text-fuchsia-200/90 sm:block">
                          You&apos;ve used all {messagingSummary?.monthlyLimit ?? 10} conversation starts this month.
                        </p>
                      ) : concurrentLimitReachedForStart ? (
                        <p className="hidden text-[10px] text-rose-200/90 sm:block">
                          You have {messagingSummary?.activeLimit ?? 10} active conversations. Archive one to continue.
                        </p>
                      ) : activeConversationFooterText ? (
                        <p className="hidden text-[11px] text-slate-400 sm:block">
                          {activeConversationFooterText}
                        </p>
                      ) : threadPrefsInLocalMode ? (
                        <p className="hidden text-[10px] text-slate-400 sm:block">
                          Archive, mute, and pin are currently stored locally on this device.
                        </p>
                      ) : null}
                    </div>
                    </div>
                  </>
                )}
                </footer>
                ) : null}

                {activeMeta?.kind === "event" && connectionEventsFeed.length > 0 ? (
                  <div className="shrink-0 overflow-hidden border-t border-white/[0.06] bg-[rgba(8,9,12,0.97)] pt-2 pb-8 md:py-2">
                    <div className="relative overflow-hidden">
                      <div className="pointer-events-none absolute bottom-0 left-0 top-0 z-10 w-8 bg-gradient-to-r from-[rgba(8,9,12,1)] to-transparent" />
                      <div className="pointer-events-none absolute bottom-0 right-0 top-0 z-10 w-8 bg-gradient-to-l from-[rgba(8,9,12,1)] to-transparent" />
                      <div
                        ref={eventsFeedScrollRef}
                        className="flex overflow-x-auto"
                        style={{ scrollbarWidth: "none", WebkitOverflowScrolling: "touch" }}
                        onMouseEnter={() => { eventsFeedPausedRef.current = true; setEventsFeedPaused(true); }}
                        onMouseLeave={() => { eventsFeedPausedRef.current = false; setEventsFeedPaused(false); }}
                        onTouchStart={() => { eventsFeedPausedRef.current = true; setEventsFeedPaused(true); }}
                        onTouchEnd={() => { setTimeout(() => { eventsFeedPausedRef.current = false; setEventsFeedPaused(false); }, 2000); }}
                      >
                        <div style={{ display: "flex", animation: "marquee-left 40s linear infinite", animationPlayState: eventsFeedPaused ? "paused" : "running", willChange: "transform" }}>
                        {[...connectionEventsFeed, ...connectionEventsFeed].map((ev, idx) => (
                          <a key={`${ev.id}-${idx}`} href={`/events/${ev.id}`} target="_blank" rel="noopener noreferrer" draggable={false}
                            className="group relative mx-1.5 w-[168px] shrink-0 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0a0b10] shadow-[0_4px_20px_rgba(0,0,0,0.5)] transition-all duration-300 hover:border-cyan-300/30"
                          >
                            <div className="relative h-[152px] w-full">
                              {ev.coverUrl ? (
                                <img src={ev.coverUrl} alt={ev.title} loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center bg-[#0e0e1c]">
                                  <span className="material-symbols-outlined text-fuchsia-300/30" style={{ fontSize: 28 }}>calendar_month</span>
                                </div>
                              )}
                              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
                              {ev.startsAt ? (
                                <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white/80 backdrop-blur-sm">{formatDateShort(ev.startsAt)}</span>
                              ) : null}
                              <div className="absolute bottom-0 left-0 right-0 px-2.5 pb-2.5 pt-6">
                                <p className="line-clamp-2 text-[11px] font-bold leading-tight text-white drop-shadow-sm">{ev.title}</p>
                                {ev.connectionNames.length > 0 ? (
                                  <div className="mt-1.5 flex items-center gap-1.5">
                                    <div className="flex -space-x-1.5">
                                      {ev.connectionAvatars.slice(0, 3).map((avatar, i) => (
                                        <div key={i} className="h-4 w-4 overflow-hidden rounded-full border border-black/60 bg-[#1a2030]">
                                          {avatar ? <img src={avatar} alt="" loading="lazy" className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-[7px] font-bold text-cyan-100">{(ev.connectionNames[i] ?? "?").slice(0, 1).toUpperCase()}</div>}
                                        </div>
                                      ))}
                                    </div>
                                    <p className="min-w-0 truncate text-[9px] font-medium text-cyan-300/70">{ev.connectionNames[0]}{ev.attendeeCount > 1 ? ` +${ev.attendeeCount - 1}` : ""}</p>
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          </a>
                        ))}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}

              </div>

              <aside className="hidden xl:flex w-[340px] shrink-0 flex-col border-l border-white/10 bg-[linear-gradient(180deg,rgba(14,15,19,0.98),rgba(10,11,14,0.98))]">
                <div className="cx-scroll h-full overflow-y-auto py-0 space-y-0">
                  {activeMeta?.kind === "event" ? (
                    <div className="flex flex-col">
                      {activeCurrentEvent ? (
                        <Link href={`/events/${activeCurrentEvent.id}`} className="block shrink-0">
                          {activeCurrentEvent.coverUrl && activeCurrentEvent.coverStatus !== "rejected" ? (
                            <img
                              src={activeCurrentEvent.coverUrl}
                              alt={activeCurrentEvent.title}
                              className="h-44 w-full object-cover"
                              onError={(e) => { e.currentTarget.style.display = "none"; }}
                            />
                          ) : (
                            <div className="flex h-44 w-full items-center justify-center bg-gradient-to-br from-[#0e2a2f] to-[#1a0d2e]">
                              <span className="material-symbols-outlined text-[48px] text-cyan-200/20">event</span>
                            </div>
                          )}
                        </Link>
                      ) : (
                        <div className="h-44 w-full animate-pulse bg-white/[0.05]" />
                      )}

                      <div className="border-b border-white/[0.07] px-4 pt-3 pb-4">
                        {activeCurrentEvent ? (
                          <>
                            <p className="mb-0.5 text-[10px] font-bold uppercase tracking-widest text-cyan-300/70">{activeCurrentEvent.eventType}</p>
                            <Link href={`/events/${activeCurrentEvent.id}`} className="block text-[15px] font-bold leading-snug text-white hover:text-cyan-100 transition-colors">
                              {activeCurrentEvent.title}
                            </Link>
                            <div className="mt-2 space-y-1.5">
                              {activeCurrentEvent.startsAt ? (
                                <div className="text-[12px] font-semibold text-[#ff8d85]">
                                  {formatSidebarEventRange(activeCurrentEvent.startsAt, activeCurrentEvent.endsAt)}
                                </div>
                              ) : null}
                              {(activeCurrentEvent.venueAddress || activeCurrentEvent.venueName || activeCurrentEvent.city || activeCurrentEvent.country) && (
                                <div className="flex items-center gap-1.5 text-[12px] text-white/50">
                                  <span className="material-symbols-outlined text-[13px] text-cyan-300/60">location_on</span>
                                  {activeCurrentEvent.venueAddress ||
                                    activeCurrentEvent.venueName ||
                                    [activeCurrentEvent.city, activeCurrentEvent.country].filter(Boolean).join(", ")}
                                </div>
                              )}
                              <div className="flex items-center gap-1.5 text-[12px] text-white/50">
                                <span className="material-symbols-outlined text-[13px] text-cyan-300/60">confirmation_number</span>
                                {activeCurrentEvent.links.some((link) => link.type === "tickets" && link.url.trim().length > 0)
                                  ? "Tickets available"
                                  : "No tickets link"}
                              </div>
                            </div>
                            {activeCurrentEvent.description && (
                              <p className="mt-2.5 text-[12px] leading-relaxed text-white/40 line-clamp-3">{activeCurrentEvent.description}</p>
                            )}
                            {activeEventOrganizer ? (
                              <div className="mt-4">
                                <SidebarPersonCard
                                  person={activeEventOrganizer}
                                  showMeta={false}
                                  href={`/profile/${activeEventOrganizer.userId}`}
                                />
                              </div>
                            ) : null}
                            <div className="mt-4 border-t border-white/[0.07] pt-4">
                              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-white/40">Connections attending</p>
                              <SidebarAvatarStrip
                                people={activeEventConnectionMembers}
                                emptyText="No accepted connections are attending yet."
                                showMeta={false}
                                maxVisibleRows={5}
                              />
                            </div>
                          </>
                        ) : (
                          <div className="animate-pulse space-y-4">
                            <div className="h-3 w-16 rounded bg-white/[0.06]" />
                            <div className="h-5 w-3/4 rounded bg-white/[0.08]" />
                            <div className="h-4 w-[220px] rounded bg-white/[0.05]" />
                            <div className="h-4 w-[140px] rounded bg-white/[0.05]" />
                            <div className="h-14 rounded-2xl bg-white/[0.04]" />
                            <div className="space-y-2 border-t border-white/[0.07] pt-4">
                              <div className="h-3 w-28 rounded bg-white/[0.05]" />
                              <div className="space-y-2">
                                {[1, 2, 3].map((i) => (
                                  <div key={i} className="flex items-center gap-3">
                                    <div className="h-10 w-10 rounded-full bg-white/[0.05]" />
                                    <div className="h-4 w-28 rounded bg-white/[0.05]" />
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                      {activeCurrentEvent ? (
                        <div className="space-y-3 px-4 py-4">
                          <SidebarAccordion title="Event settings">
                            {activeCurrentEvent.hostUserId === meId ? (
                              <div className="mt-2 space-y-3 text-[12px] text-white/70">
                                <div className="flex items-center gap-3">
                                  <span className="material-symbols-outlined text-[18px] text-white/30">group</span>
                                  <div className="flex-1">
                                    <p className="text-sm text-white/80">Limit attendees</p>
                                    <p className="text-[11px] text-slate-500">Set max capacity (1–2000)</p>
                                  </div>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-label="Limit attendees"
                                    aria-checked={eventSettingsDraft.hasCapacity}
                                    onClick={() =>
                                      setEventSettingsDraft((prev) => ({
                                        ...prev,
                                        hasCapacity: !prev.hasCapacity,
                                        capacity: !prev.hasCapacity
                                          ? prev.capacity || String(activeCurrentEvent.capacity ?? activeCurrentEvent.maxMembers ?? "")
                                          : "",
                                      }))
                                    }
                                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                                      eventSettingsDraft.hasCapacity ? "bg-[#00f5ff]" : "bg-white/20"
                                    }`}
                                  >
                                    <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${eventSettingsDraft.hasCapacity ? "translate-x-4" : "translate-x-0"}`} />
                                  </button>
                                  {eventSettingsDraft.hasCapacity ? (
                                    <input
                                      type="number"
                                      min={1}
                                      max={2000}
                                      value={eventSettingsDraft.capacity || String(activeCurrentEvent.capacity ?? activeCurrentEvent.maxMembers ?? "")}
                                      onChange={(e) =>
                                        setEventSettingsDraft((prev) => ({
                                          ...prev,
                                          capacity: e.target.value,
                                        }))
                                      }
                                      placeholder="Max"
                                      className="w-16 rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-sm text-white placeholder:text-slate-500 focus:border-cyan-300/35 focus:outline-none"
                                    />
                                  ) : null}
                                </div>

                                <div className="flex items-center gap-3 border-t border-white/6 pt-3">
                                  <span className="material-symbols-outlined text-[18px] text-white/30">checklist</span>
                                  <div className="flex-1">
                                    <p className="text-sm text-white/80">Show guest list</p>
                                    <p className="text-[11px] text-slate-500">Guests can see who is attending</p>
                                  </div>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-label="Show guest list"
                                    aria-checked={eventSettingsDraft.showGuestList}
                                    onClick={() =>
                                      setEventSettingsDraft((prev) => ({
                                        ...prev,
                                        showGuestList: !prev.showGuestList,
                                      }))
                                    }
                                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                                      eventSettingsDraft.showGuestList ? "bg-[#00f5ff]" : "bg-white/20"
                                    }`}
                                  >
                                    <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${eventSettingsDraft.showGuestList ? "translate-x-4" : "translate-x-0"}`} />
                                  </button>
                                </div>

                                <div className="flex items-center gap-3 border-t border-white/6 pt-3">
                                  <span className="material-symbols-outlined text-[18px] text-white/30">group_add</span>
                                  <div className="flex-1">
                                    <p className="text-sm text-white/80">Guests can invite friends</p>
                                    <p className="text-[11px] text-slate-500">Joined guests can invite accepted connections from the event page</p>
                                  </div>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-label="Guests can invite friends"
                                    aria-checked={eventSettingsDraft.guestsCanInvite}
                                    onClick={() =>
                                      setEventSettingsDraft((prev) => ({
                                        ...prev,
                                        guestsCanInvite: !prev.guestsCanInvite,
                                      }))
                                    }
                                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                                      eventSettingsDraft.guestsCanInvite ? "bg-[#00f5ff]" : "bg-white/20"
                                    }`}
                                  >
                                    <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${eventSettingsDraft.guestsCanInvite ? "translate-x-4" : "translate-x-0"}`} />
                                  </button>
                                </div>

                                <div className="border-t border-white/6 pt-3">
                                  <button
                                    type="button"
                                    onClick={() => void saveEventSidebarSettings()}
                                    disabled={eventSettingsBusy}
                                    className="inline-flex min-h-10 items-center justify-center rounded-full bg-[linear-gradient(135deg,#0df2f2,#d93bff)] px-4 text-sm font-semibold text-[#041316] transition hover:brightness-105 disabled:opacity-50"
                                  >
                                    {eventSettingsBusy ? "Saving…" : "Save settings"}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="mt-2 space-y-2 text-[12px] text-white/70">
                                {activeCurrentEvent.capacity || activeCurrentEvent.maxMembers ? (
                                  <SidebarInfoRow label="Attendee limit" value={activeCurrentEvent.capacity ?? activeCurrentEvent.maxMembers} />
                                ) : (
                                  <SidebarInfoRow label="Attendee limit" value="Unlimited" />
                                )}
                                <SidebarInfoRow label="Guest list visible" value={activeCurrentEvent.showGuestList ? "Yes" : "No"} />
                                <SidebarInfoRow label="Guests can invite" value={activeCurrentEvent.guestsCanInvite ? "Yes" : "No"} />
                                <p className="pt-2 text-[11px] text-white/35">Only the organiser can edit these settings.</p>
                              </div>
                            )}
                          </SidebarAccordion>
                          <SidebarAccordion title="Event tools">
                            <div className="mt-1 space-y-1">
                              <SidebarActionRow
                                icon="link"
                                title="Copy event link"
                                subtitle="Use the live event page link."
                                onClick={() => void copySidebarLink("Event link", `/events/${activeCurrentEvent.id}`)}
                              />
                              <SidebarActionRow
                                icon="share"
                                title="Share"
                                subtitle="Send this event to someone else."
                                onClick={() =>
                                  void shareSidebarLink(
                                    activeCurrentEvent.title,
                                    `/events/${activeCurrentEvent.id}`,
                                    `Join ${activeCurrentEvent.title}`
                                  )
                                }
                              />
                              <SidebarActionRow
                                icon="calendar_month"
                                title="Add to calendar"
                                subtitle="Open this event in Google Calendar."
                                onClick={() => openEventCalendar(activeCurrentEvent)}
                              />
                              <SidebarActionRow
                                icon="flag"
                                title="Report event"
                                subtitle="Flag this event for review."
                                onClick={() => setReportOpen(true)}
                              />
                            </div>
                          </SidebarAccordion>
                        </div>
                      ) : null}
                    </div>
                  ) : activeMeta?.kind === "group" ? (
                    <div className="flex flex-col">
                      {activeCurrentGroup ? (
                        <>
                          {activeCurrentGroup.coverUrl ? (
                            <img
                              src={activeCurrentGroup.coverUrl}
                              alt={activeCurrentGroup.title}
                              className="h-44 w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-44 w-full items-center justify-center bg-gradient-to-br from-[#0e2a2f] to-[#1a0d2e]">
                              <span className="material-symbols-outlined text-[48px] text-cyan-200/20">groups</span>
                            </div>
                          )}
                          <div className="border-b border-white/[0.07] px-4 pt-3 pb-4">
                            <p className="mb-0.5 text-[10px] font-bold uppercase tracking-widest text-cyan-300/70">Private group</p>
                            <p className="text-[15px] font-bold leading-snug text-white">{activeCurrentGroup.title}</p>
                            {(activeCurrentGroup.city || activeCurrentGroup.country) ? (
                              <div className="mt-2 flex items-center gap-1.5 text-[12px] text-white/50">
                                <span className="material-symbols-outlined text-[13px] text-cyan-300/60">location_on</span>
                                {[activeCurrentGroup.city, activeCurrentGroup.country].filter(Boolean).join(", ")}
                              </div>
                            ) : null}
                            {activeCurrentGroup.description ? (
                              <p className="mt-2.5 text-[12px] leading-relaxed text-white/40">{activeCurrentGroup.description}</p>
                            ) : null}
                            {activeGroupOrganizer ? (
                              <div className="mt-4">
                                <SidebarPersonCard
                                  person={activeGroupOrganizer}
                                  showMeta={false}
                                  href={`/profile/${activeGroupOrganizer.userId}`}
                                />
                              </div>
                            ) : null}
                            <div className="mt-4 border-t border-white/[0.07] pt-4">
                              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-white/40">Connections in group</p>
                              <SidebarAvatarStrip
                                people={activeGroupConnectionMembers}
                                emptyText="No accepted connections are in this group yet."
                                showMeta={false}
                                maxVisibleRows={5}
                              />
                            </div>
                          </div>
                          <div className="space-y-3 px-4 py-4">
                            <SidebarAccordion title="Group settings">
                              {activeCurrentGroup.isHost ? (
                                <div className="mt-2 space-y-3 text-[12px] text-white/70">
                                  <div className="flex items-center gap-3">
                                    <span className="material-symbols-outlined text-[18px] text-white/30">forum</span>
                                    <div className="flex-1">
                                      <p className="text-sm text-white/80">Allow members to post</p>
                                      <p className="text-[11px] text-slate-500">Switch between discussion and broadcast</p>
                                    </div>
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-label="Allow members to post"
                                      aria-checked={activeCurrentGroup.chatMode === "discussion"}
                                      onClick={() =>
                                        void updateGroupChatMode(
                                          activeCurrentGroup.chatMode === "discussion" ? "broadcast" : "discussion"
                                        )
                                      }
                                      disabled={groupSettingsBusy}
                                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                                        activeCurrentGroup.chatMode === "discussion" ? "bg-[#00f5ff]" : "bg-white/20"
                                      } disabled:opacity-50`}
                                    >
                                      <span className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${activeCurrentGroup.chatMode === "discussion" ? "translate-x-4" : "translate-x-0"}`} />
                                    </button>
                                  </div>
                                  <div className="border-t border-white/6 pt-3">
                                    <SidebarInfoRow label="Capacity" value={activeCurrentGroup.maxMembers} />
                                  </div>
                                </div>
                              ) : (
                                <div className="mt-2 space-y-2 text-[12px] text-white/70">
                                  <SidebarInfoRow label="Chat mode" value={activeCurrentGroup.chatMode === "discussion" ? "Discussion" : "Broadcast"} />
                                  <SidebarInfoRow label="Capacity" value={activeCurrentGroup.maxMembers} />
                                  <p className="pt-2 text-[11px] text-white/35">Only the organiser can edit these settings.</p>
                                </div>
                              )}
                            </SidebarAccordion>
                            <SidebarAccordion title="Group tools">
                              <div className="mt-1 space-y-1">
                                <SidebarActionRow
                                  icon="link"
                                  title="Copy group link"
                                  subtitle="Share this group page."
                                  onClick={() => void copySidebarLink("Group link", `/groups/${activeCurrentGroup.id}`)}
                                />
                                <SidebarActionRow
                                  icon="share"
                                  title="Share"
                                  subtitle="Send this group to someone else."
                                  onClick={() =>
                                    void shareSidebarLink(
                                      activeCurrentGroup.title,
                                      `/groups/${activeCurrentGroup.id}`,
                                      `Join ${activeCurrentGroup.title}`
                                    )
                                  }
                                />
                                <SidebarActionRow
                                  icon="flag"
                                  title="Report group"
                                  subtitle="Flag this group for review."
                                  onClick={() => setReportOpen(true)}
                                />
                                <SidebarActionRow
                                  icon={activeCurrentGroup.isHost ? "meeting_room" : "logout"}
                                  title={activeCurrentGroup.isHost ? "Leave / Delete group" : "Leave group"}
                                  subtitle={activeCurrentGroup.isHost ? "Transfer ownership or delete this group." : "Remove yourself from this group."}
                                  onClick={() => void openGroupExitModal()}
                                  danger
                                />
                              </div>
                            </SidebarAccordion>
                          </div>
                        </>
                      ) : (
                        <div className="space-y-4 px-4 py-5 animate-pulse">
                          <div className="h-44 rounded-2xl bg-white/[0.05]" />
                          <div className="h-4 w-20 rounded bg-white/[0.06]" />
                          <div className="h-5 w-3/4 rounded bg-white/[0.08]" />
                          <div className="h-3 w-1/2 rounded bg-white/[0.05]" />
                          <div className="h-14 rounded-2xl bg-white/[0.04]" />
                          <div className="space-y-2 border-t border-white/[0.07] pt-4">
                            <div className="h-3 w-28 rounded bg-white/[0.05]" />
                            <div className="space-y-2">
                              {[1, 2, 3].map((i) => (
                                <div key={i} className="flex items-center gap-3">
                                  <div className="h-10 w-10 rounded-full bg-white/[0.05]" />
                                  <div className="h-4 w-28 rounded bg-white/[0.05]" />
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : contactSidebarLoading || contactSidebarError || contactSidebar ? (
                    <div className="px-4 py-5">
                      <ContactSidebarPanel
                        loading={contactSidebarLoading}
                        error={contactSidebarError}
                        contact={contactSidebar}
                        searchQuery={conversationSearchQuery}
                        onSearch={setConversationSearchQuery}
                        isMuted={activeIsMuted}
                        muteLabel={activeMuteRemaining}
                        onMuteFor8h={activeThreadToken ? () => void muteThreadForHours(activeThreadToken, activeDbThreadId, 8) : undefined}
                        onMuteFor24h={activeThreadToken ? () => void muteThreadForHours(activeThreadToken, activeDbThreadId, 24) : undefined}
                        onMuteForever={activeThreadToken ? () => void muteThreadForever(activeThreadToken, activeDbThreadId) : undefined}
                        onUnmute={activeThreadToken ? () => void unmuteThread(activeThreadToken, activeDbThreadId) : undefined}
                        onReport={activeMeta.connectionId ? () => {
                          setReportFromMessageId(null);
                          setReportOpen(true);
                        } : undefined}
                        onBlock={activeMeta.connectionId ? () => void blockConnection() : undefined}
                        pinnedMessages={activePinnedMessages}
                      />
                    </div>
                  ) : (
                    <div className="px-4 py-5">
                      <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 text-sm text-slate-300">
                        Member details are available for 1:1 chats.
                      </div>
                    </div>
                  )}
                </div>
              </aside>
            </div>
          )}
        </section>
      </main>

      {eventArchiveModalOpen && eventArchiveTarget ? (
        <div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => { if (!eventArchiveBusy) setEventArchiveModalOpen(false); }} />
          <div className="relative z-10 w-full max-w-sm mx-auto rounded-t-3xl sm:rounded-3xl bg-[#0e1117] border border-white/[0.08] shadow-2xl overflow-hidden">
            <div className="flex items-center gap-3 px-5 pt-5 pb-4 border-b border-white/[0.07]">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-amber-500/10">
                <span className="material-symbols-outlined text-[18px] text-amber-400">event</span>
              </div>
              <div>
                <p className="text-[15px] font-bold text-white">Archive Event Chat</p>
                <p className="text-[11px] text-white/40 truncate max-w-[200px]">{eventArchiveTarget.title}</p>
              </div>
            </div>
            <div className="px-5 py-4 space-y-3">
              <p className="text-[13px] text-white/60 leading-relaxed">
                What would you like to do with this event?
              </p>
              <button
                type="button"
                disabled={eventArchiveBusy}
                onClick={() => void submitEventArchiveOnly()}
                className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5 text-left transition hover:bg-white/[0.07] disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[20px] text-white/50">archive</span>
                <div>
                  <p className="text-[13px] font-semibold text-white">Archive chat only</p>
                  <p className="text-[11px] text-white/40">Hide from inbox. Event stays active for attendees.</p>
                </div>
              </button>
              <button
                type="button"
                disabled={eventArchiveBusy}
                onClick={() => void submitCancelEvent()}
                className="flex w-full items-center gap-3 rounded-2xl border border-red-500/20 bg-red-500/[0.06] px-4 py-3.5 text-left transition hover:bg-red-500/[0.12] disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[20px] text-red-400">event_busy</span>
                <div>
                  <p className="text-[13px] font-semibold text-red-300">Cancel event</p>
                  <p className="text-[11px] text-white/40">Marks event as cancelled for all attendees.</p>
                </div>
              </button>
              {eventArchiveError ? <p className="text-[12px] text-red-400 text-center">{eventArchiveError}</p> : null}
              <button
                type="button"
                disabled={eventArchiveBusy}
                onClick={() => setEventArchiveModalOpen(false)}
                className="flex w-full items-center justify-center py-2 text-[12px] text-white/35 hover:text-white/60 transition disabled:opacity-50"
              >
                {eventArchiveBusy ? <span className="material-symbols-outlined animate-spin text-[14px] mr-1">progress_activity</span> : null}
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {groupExitModalOpen && groupExitTarget ? (
        <div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => { if (!groupExitBusy) { setGroupExitModalOpen(false); setGroupExitStep("choose"); } }} />
          <div className="relative z-10 w-full max-w-sm mx-auto rounded-t-3xl sm:rounded-3xl bg-[#0e1117] border border-white/[0.08] shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="flex items-center gap-3 px-5 pt-5 pb-4 border-b border-white/[0.07]">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-red-500/10">
                <span className="material-symbols-outlined text-[18px] text-red-400">meeting_room</span>
              </div>
              <div>
                <p className="text-[15px] font-bold text-white">
                  {groupExitStep === "choose" ? (groupExitTarget.isHost ? "Leave or Delete Group" : "Leave Group") : groupExitStep === "transfer" ? "Transfer Ownership" : "Delete Group"}
                </p>
                <p className="text-[11px] text-white/40 truncate max-w-[200px]">{groupExitTarget.title}</p>
              </div>
            </div>

            <div className="px-5 py-4 space-y-3">
              {groupExitStep === "choose" && (
                <>
                  {groupExitTarget.isHost ? (
                    <>
                      <p className="text-[13px] text-white/60 leading-relaxed">
                        You are the organiser. You can transfer ownership to a member and leave, or permanently delete the group for everyone.
                      </p>
                      <button
                        type="button"
                        disabled={groupExitBusy}
                        onClick={() => setGroupExitStep("transfer")}
                        className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5 text-left transition hover:bg-white/[0.07] disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined text-[20px] text-[#0df2f2]">swap_horiz</span>
                        <div>
                          <p className="text-[13px] font-semibold text-white">Transfer ownership & leave</p>
                          <p className="text-[11px] text-white/40">Pick a member to take over. Group stays active.</p>
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={groupExitBusy}
                        onClick={() => setGroupExitStep("delete")}
                        className="flex w-full items-center gap-3 rounded-2xl border border-red-500/20 bg-red-500/[0.06] px-4 py-3.5 text-left transition hover:bg-red-500/[0.12] disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined text-[20px] text-red-400">delete_forever</span>
                        <div>
                          <p className="text-[13px] font-semibold text-red-300">Delete group for everyone</p>
                          <p className="text-[11px] text-white/40">This cannot be undone. All messages will be lost.</p>
                        </div>
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="text-[13px] text-white/60 leading-relaxed">
                        You will be removed from <span className="text-white font-medium">{groupExitTarget.title}</span>. Your messages will remain visible to other members.
                      </p>
                      <button
                        type="button"
                        disabled={groupExitBusy}
                        onClick={() => void submitLeaveGroup()}
                        className="flex w-full items-center justify-center gap-2 rounded-full bg-red-500/15 border border-red-500/25 px-4 py-3 text-[13px] font-semibold text-red-300 transition hover:bg-red-500/25 disabled:opacity-50"
                      >
                        {groupExitBusy ? <span className="material-symbols-outlined animate-spin text-[16px]">progress_activity</span> : null}
                        Leave group
                      </button>
                    </>
                  )}
                </>
              )}

              {groupExitStep === "transfer" && (
                <>
                  <p className="text-[13px] text-white/60 leading-relaxed">Choose a member to become the new organiser. You will leave the group after transferring.</p>
                  {groupExitMembersLoading ? (
                    <div className="flex items-center justify-center py-6">
                      <span className="material-symbols-outlined animate-spin text-[20px] text-white/30">progress_activity</span>
                    </div>
                  ) : groupExitMembers.length === 0 ? (
                    <p className="rounded-2xl bg-white/[0.04] px-4 py-3 text-[12px] text-white/40">No other members in the group yet.</p>
                  ) : (
                    <>
                    <div className="flex items-center gap-2 rounded-2xl border border-white/[0.09] bg-white/[0.04] px-3 py-2">
                      <span className="material-symbols-outlined text-[16px] text-white/30">search</span>
                      <input
                        type="text"
                        value={groupExitMemberQuery}
                        onChange={(e) => setGroupExitMemberQuery(e.target.value)}
                        placeholder="Search members..."
                        className="flex-1 bg-transparent text-[13px] text-white placeholder:text-white/30 outline-none"
                      />
                      {groupExitMemberQuery ? <button aria-label="Close" type="button" onClick={() => setGroupExitMemberQuery("")}><span className="material-symbols-outlined text-[14px] text-white/30 hover:text-white/60">close</span></button> : null}
                    </div>
                    <div className="max-h-48 overflow-y-auto space-y-1 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-1.5">
                      {groupExitMembers.filter((m) => !groupExitMemberQuery || m.displayName.toLowerCase().includes(groupExitMemberQuery.toLowerCase()) || (m.city + " " + m.country).toLowerCase().includes(groupExitMemberQuery.toLowerCase())).map((m) => (
                        <button
                          key={m.userId}
                          type="button"
                          onClick={() => setGroupExitTransferTo(m.userId)}
                          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition ${groupExitTransferTo === m.userId ? "bg-[#0df2f2]/15 border border-[#0df2f2]/30" : "hover:bg-white/[0.05] border border-transparent"}`}
                        >
                          <div className="h-7 w-7 shrink-0 rounded-full bg-white/10 overflow-hidden">
                            {m.avatarUrl ? <img src={m.avatarUrl} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center text-[11px] font-bold text-white/50">{m.displayName[0]?.toUpperCase()}</span>}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-medium text-white truncate">{m.displayName}</p>
                            {(m.city || m.country) ? <p className="text-[11px] text-white/40 truncate">{[m.city, m.country].filter(Boolean).join(", ")}</p> : null}
                          </div>
                          {groupExitTransferTo === m.userId ? <span className="material-symbols-outlined text-[16px] text-[#0df2f2]">check_circle</span> : null}
                        </button>
                      ))}
                    </div>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={groupExitBusy || !groupExitTransferTo}
                    onClick={() => void submitGroupTransfer()}
                    className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0df2f2]/15 border border-[#0df2f2]/30 px-4 py-3 text-[13px] font-semibold text-[#0df2f2] transition hover:bg-[#0df2f2]/25 disabled:opacity-40"
                  >
                    {groupExitBusy ? <span className="material-symbols-outlined animate-spin text-[16px]">progress_activity</span> : null}
                    Transfer & leave
                  </button>
                </>
              )}

              {groupExitStep === "delete" && (
                <>
                  <p className="text-[13px] text-white/60 leading-relaxed">
                    This will permanently delete <span className="text-white font-medium">{groupExitTarget.title}</span> and remove all members. This cannot be undone.
                  </p>
                  <button
                    type="button"
                    disabled={groupExitBusy}
                    onClick={() => void submitDeleteGroup()}
                    className="flex w-full items-center justify-center gap-2 rounded-full bg-red-500/15 border border-red-500/30 px-4 py-3 text-[13px] font-semibold text-red-300 transition hover:bg-red-500/25 disabled:opacity-50"
                  >
                    {groupExitBusy ? <span className="material-symbols-outlined animate-spin text-[16px]">progress_activity</span> : null}
                    Yes, delete permanently
                  </button>
                </>
              )}

              {groupExitError ? <p className="text-[12px] text-red-400 text-center">{groupExitError}</p> : null}

              {groupExitStep !== "choose" ? (
                <button type="button" disabled={groupExitBusy} onClick={() => { setGroupExitStep("choose"); setGroupExitError(null); }} className="flex w-full items-center justify-center py-2 text-[12px] text-white/35 hover:text-white/60 transition disabled:opacity-50">
                  Back
                </button>
              ) : (
                <button type="button" disabled={groupExitBusy} onClick={() => setGroupExitModalOpen(false)} className="flex w-full items-center justify-center py-2 text-[12px] text-white/35 hover:text-white/60 transition disabled:opacity-50">
                  Cancel
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {reportOpen ? (
        <ReportDialog
          reportBusy={reportBusy}
          reportError={reportError}
          reportFromMessageId={reportFromMessageId}
          reportReason={reportReason}
          reportNote={reportNote}
          reportReasonOptions={REPORT_REASON_OPTIONS}
          setReportReason={setReportReason}
          setReportNote={setReportNote}
          onClose={() => {
            if (reportBusy) return;
            setReportOpen(false);
            setReportError(null);
            setReportFromMessageId(null);
          }}
          onSubmit={() => void submitReport()}
        />
      ) : null}

      {archiveToContinueOpen ? (
        <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="sheet-up w-full max-w-lg rounded-t-[28px] border border-white/10 bg-[#101216] shadow-[0_30px_80px_rgba(0,0,0,0.5)] sm:rounded-[28px]">
            <div className="mx-auto mt-3 h-1 w-10 rounded-full bg-white/20 sm:hidden" />
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <div>
                <p className="text-lg font-semibold text-white">Archive one to continue</p>
                <p className="mt-1 text-sm text-slate-300">You have reached your active conversation limit.</p>
              </div>
              <button
                type="button"
                onClick={() => setArchiveToContinueOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 text-slate-300 hover:border-cyan-300/35 hover:text-cyan-100"
                aria-label="Close archive selector"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="max-h-[65vh] overflow-y-auto px-5 py-4">
              {archivableActiveThreads.length === 0 ? (
                <p className="text-sm text-slate-300">No other active conversations are available to archive right now.</p>
              ) : (
                <div className="space-y-3">
                  {archivableActiveThreads.map((thread) => (
                    <div
                      key={`archive-choice-${thread.threadId}`}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-white">{thread.title}</p>
                        <p className="truncate text-xs text-slate-400">{thread.subtitle || thread.preview || "Conversation"}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void archiveThread(thread.threadId, thread.dbThreadId);
                          setArchiveToContinueOpen(false);
                        }}
                        className="inline-flex shrink-0 items-center rounded-full border border-cyan-300/30 bg-cyan-300/10 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-300/20"
                      >
                        Archive
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {blockOpen ? (
        <BlockDialog
          blockBusy={blockBusy}
          displayName={activeMeta?.title}
          onClose={() => {
            if (blockBusy) return;
            setBlockOpen(false);
          }}
          onConfirm={() => void blockConnection()}
        />
      ) : null}

      {composeOpen ? (
        <ComposeDialog
          composeQuery={composeQuery}
          filteredComposeConnections={filteredComposeConnections}
          filteredComposeTrips={filteredComposeTrips}
          setComposeQuery={setComposeQuery}
          onClose={() => {
            setComposeOpen(false);
            setComposeQuery("");
          }}
          onSelectConnection={(target) => {
            void (async () => {
              if (!meId || !target.otherUserId) return;
              try {
                // Prefer the accepted connection thread over a direct thread
                let token: string | null = null;
                const connRes = await supabase
                  .from("connections")
                  .select("id")
                  .eq("status", "accepted")
                  .or(`and(requester_id.eq.${meId},target_id.eq.${target.otherUserId}),and(requester_id.eq.${target.otherUserId},target_id.eq.${meId})`)
                  .order("created_at", { ascending: false })
                  .limit(1)
                  .maybeSingle();
                if (!connRes.error && connRes.data) {
                  token = `conn:${(connRes.data as { id: string }).id}`;
                } else {
                  const { data, error } = await supabase.rpc("cx_ensure_pair_thread", {
                    p_user_a: meId,
                    p_user_b: target.otherUserId,
                    p_actor: meId,
                  });
                  if (error) throw error;
                  const threadId = typeof data === "string" ? data : null;
                  if (!threadId) throw new Error("Failed to open direct thread.");
                  token = `direct:${threadId}`;
                }
                setKindFilter("connection");
                setComposeOpen(false);
                setComposeQuery("");
                if (typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches) {
                  router.push(buildInboxUrl({ threadToken: token, kind: "connection" }), { scroll: false });
                  return;
                }
                setActiveThreadToken(token);
                router.replace(buildInboxUrl({ threadToken: token, kind: "connection" }), { scroll: false });
              } catch (error) {
                setThreadError(error instanceof Error ? toUserMessage(error.message) : "Failed to open thread.");
              }
            })();
          }}
          onSelectTrip={(target) => {
            const token = `trip:${target.tripId}`;
            setKindFilter("connection");
            setComposeOpen(false);
            setComposeQuery("");
            if (typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches) {
              router.push(buildInboxUrl({ threadToken: token, kind: "connection" }), { scroll: false });
              return;
            }
            setActiveThreadToken(token);
            router.replace(buildInboxUrl({ threadToken: token, kind: "connection" }), { scroll: false });
          }}
        />
      ) : null}

      {feedLightboxUrl ? (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          onClick={() => setFeedLightboxUrl(null)}
        >
          <button aria-label="Close"
            type="button"
            onClick={() => setFeedLightboxUrl(null)}
            className="absolute top-4 right-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
          <img
            src={feedLightboxUrl}
            alt=""
            className="max-h-[90dvh] max-w-full rounded-2xl object-contain shadow-[0_20px_60px_rgba(0,0,0,0.8)]"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      ) : null}

      <DarkConnectModal
        open={connectRequestModal.open}
        onClose={() => setConnectRequestModal(EMPTY_CONNECT_REQUEST_MODAL)}
        targetUserId={connectRequestModal.targetUserId ?? ""}
        targetName={connectRequestModal.targetName}
        targetPhotoUrl={connectRequestModal.targetPhotoUrl}
        connectContext={connectRequestModal.connectContext}
        tripId={connectRequestModal.tripId}
      />

      {chatBookingOpen && activeMeta?.otherUserId ? (
        <BookSessionModal
          open={chatBookingOpen}
          mode="chat"
          teacherUserId={activeMeta.otherUserId}
          teacherName={activeMeta.title}
          teacherPhotoUrl={activeMeta.avatarUrl}
          initialServiceType="private_class"
          contextLabel={chatBookingContextLabel}
          onClose={() => setChatBookingOpen(false)}
          onSubmitted={(message) => {
            setThreadInfo(message);
            setChatBookingOpen(false);
          }}
        />
      ) : null}

      {activityComposerOpen && activeMeta?.otherUserId ? (
        <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/70 px-3 py-3 backdrop-blur-md sm:items-center">
          <div
            data-testid="activity-composer-modal"
            className="relative w-full max-w-[520px] overflow-hidden rounded-[28px] border border-white/[0.08] shadow-[0_32px_80px_rgba(0,0,0,0.6)] sm:rounded-[32px]"
            style={{ background: "radial-gradient(circle at 15% 0%, rgba(13,204,242,0.08), transparent 45%), radial-gradient(circle at 85% 100%, rgba(217,59,255,0.08), transparent 45%), #080e14" }}
          >
            {/* Top-right cluster: [counter | close] then add member below */}
            <div className="absolute top-3 right-3 z-10 flex flex-col items-end gap-1.5">
              <div className="flex items-center gap-1.5">
                <button type="button" disabled={activityBusy} onClick={() => { setActivityComposerOpen(false); setActivityNoteOpen(false); }}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-white/40 hover:text-white transition-colors disabled:opacity-40" aria-label="Close">
                  <span className="material-symbols-outlined text-[16px]">close</span>
                </button>
              </div>
              {activitySupportsLinkedMember && (filteredActivityLinkedConnectionOptions.length > 0 || activityDraft.linkedMemberUserId) && (
                <button type="button" onClick={() => setActivityLinkedPickerOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.04] px-3 py-1.5 text-[11px] font-semibold text-white/45 hover:text-white/80 transition-colors">
                  <span className="material-symbols-outlined text-[13px]">group_add</span>
                  Add member
                </button>
              )}
            </div>

            {/* Header */}
            <div className="flex items-center gap-4 px-6 pt-6 pb-5 border-b border-white/[0.07]">
              <div className="h-14 w-14 shrink-0 rounded-2xl border border-white/10 bg-cover bg-center"
                style={{ backgroundImage: activeMeta.avatarUrl ? `url(${activeMeta.avatarUrl})` : "linear-gradient(135deg, rgba(13,204,242,0.25), rgba(217,59,255,0.25))" }} />
              <div className="min-w-0 pr-24">
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white/35">Invite to Activity</p>
                <h3 className="truncate text-xl font-extrabold tracking-tight text-white leading-tight">{activeMeta.title}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="text-[11px] text-white/35">What would you like to do?</p>
                  {activityRequestsLimit !== null && activityRequestsUsed !== null && (
                    <div className="flex items-center gap-1 rounded-full border border-white/[0.07] bg-white/[0.025] px-2.5 py-1 text-[10px]">
                      <span className={activityRequestsUsed >= activityRequestsLimit ? "font-bold text-rose-400" : activityRequestsUsed >= activityRequestsLimit * 0.8 ? "font-bold text-amber-400" : "font-semibold text-[#0df2f2]"}>
                        {Math.max(0, activityRequestsLimit - activityRequestsUsed)}
                      </span>
                      <span className="text-white/30">left this month</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Scrollable body */}
            <div className="max-h-[min(65svh,520px)] overflow-y-auto overscroll-contain px-5 pt-5 pb-4 space-y-4">

              {activityPendingWarning ? (
                <PendingRequestBanner
                  message={activityPendingWarning}
                  ctaHref={
                    activityPendingThreadToken
                      ? `/messages?thread=${activityPendingThreadToken}`
                      : activeMeta?.otherUserId
                      ? `/messages?to=${activeMeta.otherUserId}`
                      : "/messages?tab=pending"
                  }
                  onCtaClick={() => setActivityComposerOpen(false)}
                  className="mb-1"
                />
              ) : null}

              {activityComposerError ? (
                <p className="rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
                  {activityComposerError}
                </p>
              ) : null}

              {/* Activity type icon grid */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {ACTIVITY_TYPES.map((type) => {
                  const sel = activityDraft.activityType === type;
                  const icon = ACTIVITY_TYPE_ICONS[type] ?? "star";
                  return (
                    <button
                      key={type}
                      type="button"
                      data-testid={type === activityDraft.activityType ? "activity-type-select" : undefined}
                      onClick={() => setActivityDraft((prev) => ({ ...prev, activityType: type }))}
                      className={`group relative flex flex-col items-center gap-1.5 rounded-2xl border px-2 py-3 text-center transition-all duration-150 ${
                        sel
                          ? "border-[#0df2f2]/40 bg-gradient-to-br from-[#0df2f2]/10 to-[#d93bff]/10 shadow-[0_0_16px_rgba(13,204,242,0.12)]"
                          : "border-white/[0.07] bg-white/[0.03] hover:border-white/15 hover:bg-white/[0.06]"
                      }`}
                    >
                      {sel && <span className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-[#0df2f2]/30" />}
                      <span
                        className={`material-symbols-outlined text-[20px] transition-colors ${sel ? "text-[#0df2f2]" : "text-white/40 group-hover:text-white/60"}`}
                        style={{ fontVariationSettings: sel ? "'FILL' 1" : "'FILL' 0" }}
                      >
                        {icon}
                      </span>
                      <span className={`text-[10px] font-semibold leading-tight transition-colors ${sel ? "text-white" : "text-white/55 group-hover:text-white/80"}`}>
                        {activityTypeLabel(type)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Travel companion picker */}
              {activitySupportsLinkedMember && (activityDraft.linkedMemberUserId || activityLinkedPickerOpen) ? (
                <div className="space-y-2">
                  {activityDraft.linkedMemberUserId ? (() => {
                    const member = activityLinkedConnectionOptions.find((o) => o.userId === activityDraft.linkedMemberUserId);
                    return (
                      <div className="flex items-center gap-3 rounded-2xl border border-[#0df2f2]/20 bg-[linear-gradient(90deg,rgba(13,204,242,0.08),rgba(217,59,255,0.06))] px-3 py-2.5">
                        {member?.avatarUrl ? (
                          <img src={member.avatarUrl} alt={member.displayName} className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-[#0df2f2]/30" />
                        ) : (
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[linear-gradient(135deg,rgba(13,204,242,0.25),rgba(217,59,255,0.25))] ring-2 ring-[#0df2f2]/20 text-[#0df2f2]">
                            <span className="material-symbols-outlined text-[18px]">person</span>
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] font-bold uppercase tracking-widest text-[#0df2f2]/60">Added member</p>
                          <p className="truncate text-sm font-black text-white">{member?.displayName ?? "Connection"}</p>
                          {member && [member.city, member.country].filter(Boolean).join(", ") ? (
                            <p className="truncate text-[11px] text-white/35">{[member.city, member.country].filter(Boolean).join(", ")}</p>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => setActivityDraft((prev) => ({ ...prev, linkedMemberUserId: "" }))}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-white/40 transition hover:border-rose-400/30 hover:bg-rose-400/10 hover:text-rose-400"
                          aria-label="Remove member"
                        >
                          <span className="material-symbols-outlined text-[15px]">close</span>
                        </button>
                      </div>
                    );
                  })() : null}
                  {activityLinkedPickerOpen ? (
                    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3 space-y-2">
                      <input type="text" value={activityLinkedMemberQuery}
                        onChange={(e) => setActivityLinkedMemberQuery(e.target.value)}
                        placeholder="Search connection…"
                        className="w-full rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-sm text-white placeholder-white/25 outline-none focus:border-[#0df2f2]/30 transition" />
                      <div className="max-h-40 space-y-1.5 overflow-y-auto">
                        <button type="button" onClick={() => setActivityDraft((prev) => ({ ...prev, linkedMemberUserId: "" }))}
                          className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-sm transition ${!activityDraft.linkedMemberUserId ? "border-[#0df2f2]/30 bg-[#0df2f2]/8 text-white" : "border-white/[0.07] bg-transparent text-white/60 hover:text-white"}`}>
                          <span>No companion</span>
                          {!activityDraft.linkedMemberUserId ? <span className="material-symbols-outlined text-[15px] text-[#0df2f2]">check</span> : null}
                        </button>
                        {filteredActivityLinkedConnectionOptions.map((option) => {
                          const isSelected = activityDraft.linkedMemberUserId === option.userId;
                          return (
                            <button key={option.userId} type="button"
                              onClick={() => { setActivityDraft((prev) => ({ ...prev, linkedMemberUserId: option.userId })); setActivityLinkedPickerOpen(false); setActivityLinkedMemberQuery(""); }}
                              className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition ${isSelected ? "border-[#0df2f2]/30 bg-[#0df2f2]/8 text-white" : "border-white/[0.07] bg-transparent text-white/70 hover:text-white"}`}>
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-semibold">{option.displayName}</span>
                                {[option.city, option.country].filter(Boolean).join(", ") ? <span className="block truncate text-xs text-white/35">{[option.city, option.country].filter(Boolean).join(", ")}</span> : null}
                              </span>
                              {isSelected ? <span className="material-symbols-outlined text-[15px] text-[#0df2f2]">check</span> : null}
                            </button>
                          );
                        })}
                        {filteredActivityLinkedConnectionOptions.length === 0 ? (
                          <p className="px-3 py-3 text-sm text-white/35">No matching connections.</p>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Date */}
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setActivityDraft((prev) => ({ ...prev, dateMode: "set" }))}
                    className={`rounded-xl border px-3 py-2 text-[12px] font-semibold transition ${activityDraft.dateMode === "set" ? "border-[#0df2f2]/40 bg-[#0df2f2]/10 text-white" : "border-white/[0.07] bg-white/[0.03] text-white/55 hover:border-white/15"}`}>
                    Set date
                  </button>
                  <button type="button" onClick={() => setActivityDraft((prev) => ({ ...prev, dateMode: "none", startAt: "", endAt: "" }))}
                    className={`rounded-xl border px-3 py-2 text-[12px] font-semibold transition ${activityDraft.dateMode === "none" ? "border-[#0df2f2]/40 bg-[#0df2f2]/10 text-white" : "border-white/[0.07] bg-white/[0.03] text-white/55 hover:border-white/15"}`}>
                    No date
                  </button>
                </div>
                {activityDraft.dateMode === "set" && (
                  <div className={`grid gap-3 ${activityDraftUsesDateRange ? "grid-cols-2" : "grid-cols-1"}`}>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 material-symbols-outlined text-[16px] text-white/40">calendar_today</span>
                      <input data-testid="activity-composer-start" type="date" value={activityDraft.startAt}
                        onChange={(e) => setActivityDraft((prev) => ({ ...prev, startAt: e.target.value }))}
                        className="dark-calendar-input w-full rounded-xl border border-white/[0.08] bg-white/[0.04] py-2.5 pl-9 pr-3 text-sm text-white outline-none focus:border-[#0df2f2]/30 transition" />
                    </div>
                    {activityDraftUsesDateRange && (
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 material-symbols-outlined text-[16px] text-white/40">calendar_today</span>
                        <input data-testid="activity-composer-end" type="date" value={activityDraft.endAt}
                          onChange={(e) => setActivityDraft((prev) => ({ ...prev, endAt: e.target.value }))}
                          className="dark-calendar-input w-full rounded-xl border border-white/[0.08] bg-white/[0.04] py-2.5 pl-9 pr-3 text-sm text-white outline-none focus:border-[#0df2f2]/30 transition" />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Note — collapsible */}
              {!activityNoteOpen ? (
                <button type="button" onClick={() => setActivityNoteOpen(true)} className="flex items-center gap-1.5 text-xs text-white/35 hover:text-white/60 transition-colors">
                  <span className="material-symbols-outlined text-[14px]">add</span>
                  Add a note
                </button>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/35">Note (optional)</label>
                    <span className="text-[10px] text-white/25">{activityDraft.note.length}/600</span>
                  </div>
                  <textarea data-testid="activity-composer-note" autoFocus rows={3} maxLength={600}
                    value={activityDraft.note}
                    onChange={(e) => setActivityDraft((prev) => ({ ...prev, note: e.target.value }))}
                    placeholder="Add context, timing, or what you want to do together."
                    className="w-full resize-none rounded-xl border border-white/[0.08] bg-white/[0.04] px-4 py-3 text-sm text-white placeholder-white/25 outline-none focus:border-[#0df2f2]/30 focus:bg-white/[0.06] transition" />
                </div>
              )}
            </div>

            {/* Flush footer */}
            <div className="flex flex-col gap-2 border-t border-white/[0.07] px-5 py-4">
              <button type="button" disabled={activityBusy || Boolean(activityPendingWarning)}
                onClick={() => void submitActivityInvite()}
                data-testid="activity-composer-submit"
                className="h-12 w-full rounded-2xl text-sm font-bold tracking-wide text-[#040a0f] disabled:opacity-40 transition-all hover:brightness-110 hover:scale-[1.01] active:scale-[0.99]"
                style={{ backgroundImage: "linear-gradient(90deg, #0df2f2 0%, #7c3aff 50%, #ff00ff 100%)" }}>
                {activityBusy ? "Sending…" : "Send invite"}
              </button>
              <button type="button" disabled={activityBusy} onClick={() => { setActivityComposerOpen(false); setActivityNoteOpen(false); }}
                className="h-10 w-full rounded-2xl border border-white/[0.07] text-sm font-medium text-white/35 hover:border-white/15 hover:text-white/60 transition-colors disabled:opacity-40">
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ShareInquiryInfoModal
        open={Boolean(shareInquiryContext)}
        inquiryLabel={
          shareInquiryContext && typeof shareInquiryContext.metadata.inquiry_kind === "string"
            ? SERVICE_INQUIRY_KIND_LABELS[shareInquiryContext.metadata.inquiry_kind as ServiceInquiryKind] ?? "Teaching services"
            : shareInquiryContext?.title || "Teaching services"
        }
        blocks={shareInquiryBlocks}
        busy={shareInquiryBusy}
        error={shareInquiryError}
        onClose={() => {
          if (shareInquiryBusy) return;
          setShareInquiryContext(null);
          setShareInquiryBlocks([]);
          setShareInquiryError(null);
        }}
        onConfirm={(payload) => void acceptServiceInquiryShare(payload)}
      />

      <ConfirmationDialog
        open={Boolean(messageToDelete)}
        title="Delete this message?"
        description="It's removed for everyone in this chat. This can't be undone."
        summary={messageToDelete ? toSingleLineText(parseReplyPayload(messageToDelete.body).text, 160) : undefined}
        confirmLabel="Delete"
        confirmVariant="danger"
        onCancel={() => setMessageToDelete(null)}
        onConfirm={() => {
          const message = messageToDelete;
          setMessageToDelete(null);
          if (message) void deleteOwnMessage(message);
        }}
      />

      {/* Activate conversation confirmation modal */}
      {cancelConfirmContext ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 px-4 backdrop-blur-md">
          <div
            className="relative w-full max-w-[400px] overflow-hidden rounded-[28px] border border-white/[0.08] p-6 shadow-[0_32px_80px_rgba(0,0,0,0.6)]"
            style={{ background: "radial-gradient(circle at 20% 0%, rgba(13,242,242,0.08), transparent 50%), radial-gradient(circle at 80% 100%, rgba(217,59,255,0.1), transparent 50%), #080e14" }}
          >
            {/* Top gradient line */}
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-[#0df2f2]/40 via-[#b94dff]/40 to-transparent" />

            <button aria-label="Close"
              type="button"
              onClick={() => setCancelConfirmContext(null)}
              className="absolute right-4 top-4 flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-white/40 hover:text-white transition-colors"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>

            <div className="mb-5 flex items-center gap-3">
              <div
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#0df2f2]/20"
                style={{ background: "linear-gradient(135deg, rgba(13,242,242,0.12), rgba(217,59,255,0.12))" }}
              >
                <span className="material-symbols-outlined text-[#0df2f2]" style={{ fontSize: 22 }}>cancel</span>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#0df2f2]/50">Cancel request</p>
                <p className="text-lg font-bold text-white leading-tight">{cancelConfirmContext.title}</p>
              </div>
            </div>

            <p className="mb-4 text-sm text-white/50">Are you sure you want to cancel this request? The other member will be notified.</p>

            <div className="mb-4">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#0df2f2]/40">Add a note (optional)</p>
              <textarea
                value={cancelConfirmNote}
                onChange={(e) => setCancelConfirmNote(e.target.value)}
                placeholder="Let them know why you're cancelling…"
                maxLength={300}
                rows={3}
                className="w-full resize-none rounded-2xl border border-[#0df2f2]/[0.12] bg-white/[0.04] px-4 py-3 text-sm text-white placeholder-white/20 outline-none focus:border-[#0df2f2]/30 transition-colors"
              />
            </div>

            <button
              type="button"
              disabled={Boolean(requestActionBusyId)}
              onClick={async () => {
                const ctx = cancelConfirmContext;
                setCancelConfirmContext(null);
                await updateRequestContext(ctx.contextId, "cancel", cancelConfirmNote);
                setCancelConfirmNote("");
              }}
              className="h-12 w-full rounded-2xl text-sm font-bold tracking-wide text-[#040a0f] transition-all hover:brightness-110 disabled:opacity-40"
              style={{ backgroundImage: "linear-gradient(90deg, #0df2f2 0%, #7c3aff 50%, #ff00ff 100%)" }}
            >
              {requestActionBusyId ? "Cancelling…" : "Cancel request"}
            </button>
            <button
              type="button"
              onClick={() => setCancelConfirmContext(null)}
              className="mt-2 h-10 w-full rounded-2xl border border-white/[0.07] text-sm font-medium text-white/35 hover:text-white/60 transition-colors"
            >
              Keep request
            </button>
          </div>
        </div>
      ) : null}

      {editActivityContext ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 px-4 backdrop-blur-md">
          <div
            className="relative w-full max-w-[400px] overflow-hidden rounded-[28px] border border-white/[0.08] p-6 shadow-[0_32px_80px_rgba(0,0,0,0.6)]"
            style={{ background: "radial-gradient(circle at 20% 0%, rgba(13,242,242,0.08), transparent 50%), radial-gradient(circle at 80% 100%, rgba(217,59,255,0.1), transparent 50%), #080e14" }}
          >
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-[#0df2f2]/40 via-[#b94dff]/40 to-transparent" />
            <button aria-label="Close"
              type="button"
              onClick={() => setEditActivityContext(null)}
              className="absolute right-4 top-4 flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-white/40 hover:text-white transition-colors"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
            <div className="mb-5 flex items-center gap-3">
              <div
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#0df2f2]/20"
                style={{ background: "linear-gradient(135deg, rgba(13,242,242,0.12), rgba(217,59,255,0.12))" }}
              >
                <span className="material-symbols-outlined text-[#0df2f2]" style={{ fontSize: 22 }}>edit</span>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#0df2f2]/50">Update request</p>
                <p className="text-lg font-bold text-white leading-tight">{editActivityContext.title}</p>
              </div>
            </div>
            {(() => {
              const usesRange = activityUsesDateRange(editActivityContext.activityType);
              return (
                <div className="space-y-3 mb-5">
                  {/* Date mode toggle */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditActivityContext((prev) => prev ? { ...prev, dateMode: "set" } : null)}
                      className={`rounded-xl border px-3 py-2 text-[12px] font-semibold transition ${editActivityContext.dateMode === "set" ? "border-[#0df2f2]/40 bg-[#0df2f2]/10 text-white" : "border-white/[0.07] bg-white/[0.03] text-white/55 hover:border-white/15"}`}
                    >
                      Set date
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditActivityContext((prev) => prev ? { ...prev, dateMode: "none", startAt: "", endAt: "" } : null)}
                      className={`rounded-xl border px-3 py-2 text-[12px] font-semibold transition ${editActivityContext.dateMode === "none" ? "border-[#0df2f2]/40 bg-[#0df2f2]/10 text-white" : "border-white/[0.07] bg-white/[0.03] text-white/55 hover:border-white/15"}`}
                    >
                      No date
                    </button>
                  </div>
                  {editActivityContext.dateMode === "set" && (
                    <div className={`grid gap-3 ${usesRange ? "grid-cols-2" : "grid-cols-1"}`}>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 material-symbols-outlined text-[16px] text-white/40">calendar_today</span>
                        <input
                          type="date"
                          value={editActivityContext.startAt}
                          onChange={(e) => setEditActivityContext((prev) => prev ? { ...prev, startAt: e.target.value } : null)}
                          className="w-full rounded-xl border border-white/[0.08] bg-white/[0.04] py-2.5 pl-9 pr-3 text-sm text-white outline-none focus:border-[#0df2f2]/30 transition [color-scheme:dark]"
                        />
                      </div>
                      {usesRange && (
                        <div className="relative">
                          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 material-symbols-outlined text-[16px] text-white/40">calendar_today</span>
                          <input
                            type="date"
                            value={editActivityContext.endAt}
                            onChange={(e) => setEditActivityContext((prev) => prev ? { ...prev, endAt: e.target.value } : null)}
                            className="w-full rounded-xl border border-white/[0.08] bg-white/[0.04] py-2.5 pl-9 pr-3 text-sm text-white outline-none focus:border-[#0df2f2]/30 transition [color-scheme:dark]"
                          />
                        </div>
                      )}
                    </div>
                  )}
                  {/* Note */}
                  <div>
                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#0df2f2]/40">Note (optional)</p>
                    <textarea
                      value={editActivityContext.note}
                      onChange={(e) => setEditActivityContext((prev) => prev ? { ...prev, note: e.target.value } : null)}
                      placeholder="Add a note for the other member…"
                      maxLength={500}
                      rows={3}
                      className="w-full resize-none rounded-2xl border border-[#0df2f2]/[0.12] bg-white/[0.04] px-4 py-3 text-sm text-white placeholder-white/20 outline-none focus:border-[#0df2f2]/30 transition-colors"
                    />
                  </div>
                </div>
              );
            })()}
            <button
              type="button"
              disabled={editActivityBusy}
              onClick={async () => {
                const ctx = editActivityContext;
                if (!ctx) return;
                setEditActivityBusy(true);
                setThreadError(null);
                try {
                  const token = await resolveAccessToken();
                  const response = await fetch(`/api/activities/${encodeURIComponent(ctx.sourceId)}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                    body: JSON.stringify({
                      note: ctx.note || null,
                      startAt: ctx.dateMode === "set" ? (ctx.startAt || null) : null,
                      endAt: ctx.dateMode === "set" && activityUsesDateRange(ctx.activityType) ? (ctx.endAt || null) : null,
                    }),
                  });
                  const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
                  if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Failed to update activity.");
                  setEditActivityContext(null);
                  await refreshActiveInquiryThread();
                } catch (err) {
                  setThreadError(err instanceof Error ? toUserMessage(err.message) : "Could not update this activity.");
                } finally {
                  setEditActivityBusy(false);
                }
              }}
              className="h-12 w-full rounded-2xl text-sm font-bold tracking-wide text-[#040a0f] transition-all hover:brightness-110 disabled:opacity-40"
              style={{ backgroundImage: "linear-gradient(90deg, #0df2f2 0%, #7c3aff 50%, #ff00ff 100%)" }}
            >
              {editActivityBusy ? "Saving…" : "Save changes"}
            </button>
            <button
              type="button"
              onClick={() => setEditActivityContext(null)}
              className="mt-2 h-10 w-full rounded-2xl border border-white/[0.07] text-sm font-medium text-white/35 hover:text-white/60 transition-colors"
            >
              Discard
            </button>
          </div>
        </div>
      ) : null}

      {showFirstMessageModal ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 px-4 backdrop-blur-md">
          <div
            className="relative w-full max-w-[420px] overflow-hidden rounded-[28px] border border-white/[0.08] p-6 shadow-[0_32px_80px_rgba(0,0,0,0.6)]"
            style={{ background: "radial-gradient(circle at 20% 0%, rgba(13,204,242,0.07), transparent 50%), radial-gradient(circle at 80% 100%, rgba(217,59,255,0.07), transparent 50%), #080e14" }}
          >
            <button aria-label="Close"
              type="button"
              onClick={() => { setShowFirstMessageModal(false); setFirstMessageBody(""); }}
              className="absolute right-4 top-4 flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-white/40 hover:text-white transition-colors"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>

            <div className="mb-5 flex items-center gap-3">
              <div
                className="h-12 w-12 shrink-0 rounded-2xl border border-white/10 bg-cover bg-center"
                style={{ backgroundImage: activeMeta?.avatarUrl ? `url(${activeMeta.avatarUrl})` : "linear-gradient(135deg,rgba(13,204,242,0.25),rgba(217,59,255,0.25))" }}
              />
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/35">First message to</p>
                <p className="text-lg font-bold text-white leading-tight">{activeMeta?.title ?? "this member"}</p>
              </div>
            </div>

            <p className="mb-4 text-[12px] leading-5 text-white/45">
              {interactionStatus === "pending"
                ? "You have a pending connection request. You can still send a first message — it will appear in their Requests tab."
                : "No connection yet. Your message will appear in their Requests tab. Once they reply, the conversation opens for 30 days."}
            </p>

            <textarea
              value={firstMessageBody}
              onChange={(e) => setFirstMessageBody(e.target.value)}
              placeholder={`Say hi to ${activeMeta?.title ?? "them"}…`}
              rows={3}
              className="mb-4 w-full resize-none rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-3 text-sm text-white placeholder-white/25 focus:border-cyan-400/40 focus:outline-none"
            />

            <p className="mb-4 text-center text-[11px] text-white/35">
              Uses <span className="font-semibold text-white/60">1 chat activation</span> · {monthlyActivationRemaining ?? 0} left this period
            </p>

            <button
              type="button"
              disabled={!firstMessageBody.trim() || chatFooterBusy === "activate" || monthlyLimitReachedForStart || concurrentLimitReachedForStart}
              onClick={() => void sendFirstMessageRequest(firstMessageBody)}
              className="h-12 w-full rounded-2xl text-sm font-bold tracking-wide text-[#040a0f] disabled:opacity-40 transition-all hover:brightness-110"
              style={{ backgroundImage: "linear-gradient(90deg, #0df2f2 0%, #7c3aff 50%, #ff00ff 100%)" }}
            >
              {chatFooterBusy === "activate" ? "Sending…" : "Send message"}
            </button>
            <button
              type="button"
              onClick={() => { setShowFirstMessageModal(false); setFirstMessageBody(""); }}
              className="mt-2 h-10 w-full rounded-2xl border border-white/[0.07] text-sm font-medium text-white/35 hover:text-white/60 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {showActivateConfirm ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 px-4 backdrop-blur-md">
          <div
            className="relative w-full max-w-[400px] overflow-hidden rounded-[28px] border border-white/[0.08] p-6 shadow-[0_32px_80px_rgba(0,0,0,0.6)]"
            style={{ background: "radial-gradient(circle at 20% 0%, rgba(13,204,242,0.07), transparent 50%), radial-gradient(circle at 80% 100%, rgba(217,59,255,0.07), transparent 50%), #080e14" }}
          >
            <button aria-label="Close"
              type="button"
              onClick={() => setShowActivateConfirm(false)}
              className="absolute right-4 top-4 flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-white/40 hover:text-white transition-colors"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>

            <div className="mb-5 flex items-center gap-3">
              <div
                className="h-12 w-12 shrink-0 rounded-2xl border border-white/10 bg-cover bg-center"
                style={{ backgroundImage: activeMeta?.avatarUrl ? `url(${activeMeta.avatarUrl})` : "linear-gradient(135deg,rgba(13,204,242,0.25),rgba(217,59,255,0.25))" }}
              />
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/35">Activate chat with</p>
                <p className="text-lg font-bold text-white leading-tight">{activeMeta?.title ?? "this member"}</p>
              </div>
            </div>
            <p className="mb-5 text-center text-sm text-white/55">
              Chat activations used: <span className="font-semibold text-white">{messagingSummary?.monthlyUsed ?? 0} / {messagingSummary?.monthlyLimit ?? 10}</span>
              {messagingSummary?.cycleEnd ? <span className="ml-1 text-white/30">· resets {new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(new Date(messagingSummary.cycleEnd).getTime() + 24 * 60 * 60 * 1000))}</span> : null}
            </p>

            <button
              type="button"
              disabled={chatFooterCta?.disabled ?? false}
              onClick={() => {
                setShowActivateConfirm(false);
                void activateConversationFromThread();
              }}
              className="h-12 w-full rounded-2xl text-sm font-bold tracking-wide text-[#040a0f] disabled:opacity-40 transition-all hover:brightness-110"
              style={{ backgroundImage: "linear-gradient(90deg, #0df2f2 0%, #7c3aff 50%, #ff00ff 100%)" }}
            >
              {chatFooterBusy === "activate" ? "Activating…" : "Start Conversation"}
            </button>
            <button
              type="button"
              onClick={() => setShowActivateConfirm(false)}
              className="mt-2 h-10 w-full rounded-2xl border border-white/[0.07] text-sm font-medium text-white/35 hover:text-white/60 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      <style jsx global>{`
        .cx-scroll::-webkit-scrollbar {
          width: 10px;
          height: 10px;
        }
        .cx-scroll::-webkit-scrollbar-track {
          background: rgba(255, 255, 255, 0.04);
          border-radius: 9999px;
        }
        .cx-scroll::-webkit-scrollbar-thumb {
          background: rgba(148, 163, 184, 0.45);
          border: 2px solid transparent;
          background-clip: padding-box;
          border-radius: 9999px;
        }
        .cx-scroll::-webkit-scrollbar-thumb:hover {
          background: rgba(148, 163, 184, 0.72);
          border: 2px solid transparent;
          background-clip: padding-box;
        }
        .cx-scroll {
          scrollbar-color: rgba(148, 163, 184, 0.65) rgba(255, 255, 255, 0.04);
          scrollbar-width: thin;
        }
      `}</style>
    </div>
  );
}

function MessagesPageFallback() {
  return (
    <div className="font-sans flex h-[100dvh] flex-col overflow-hidden bg-[#0A0A0A] text-white">
      <Nav />
      <div className="flex-1 p-4 sm:p-6">
        <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white/70">
          Loading messages...
        </div>
      </div>
    </div>
  );
}

export default function MessagesPage() {
  return (
    <Suspense fallback={<MessagesPageFallback />}>
      <MessagesPageContent />
    </Suspense>
  );
}
