import type { AppEmailKind, AppEmailParams, EmailCopy } from "@/lib/email/types";
import { eventCoverTimeZone } from "@/lib/events/generated-cover";

export type TripSummary = {
  city: string;
  country: string;
  startDate: string | null;
  endDate: string | null;
};

export type EventSummary = {
  title: string;
  city: string | null;
  country: string | null;
  startsAt: string | null;
};

export type HostingSummary = {
  requestType: string | null;
  arrivalDate: string | null;
  departureDate: string | null;
};

export type SyncSummary = {
  syncType: string | null;
  scheduledAt: string | null;
};

function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function formatDateBadge(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const day = new Intl.DateTimeFormat("en-US", { day: "2-digit" }).format(date);
  const month = new Intl.DateTimeFormat("en-US", { month: "short" }).format(date).toUpperCase();
  return `${day}-${month}`;
}

function formatDateTime(value: string | null | undefined, timeZone?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: timeZone ?? undefined,
  }).format(date);
}

function formatTripDateBadge(trip: TripSummary | null) {
  if (!trip) return null;
  const start = formatDateBadge(trip.startDate);
  const end = formatDateBadge(trip.endDate);
  if (start && end) return `${start} - ${end}`;
  return start || end;
}

function formatHostingDateBadge(hosting: HostingSummary | null) {
  if (!hosting) return null;
  const start = formatDateBadge(hosting.arrivalDate);
  const end = formatDateBadge(hosting.departureDate);
  if (start && end) return `${start} - ${end}`;
  return start || end;
}

function formatTripCity(trip: TripSummary | null) {
  return trip?.city?.trim() || "Trip";
}

function formatTripCountry(trip: TripSummary | null) {
  return trip?.country?.trim().toUpperCase() || "";
}

function formatTripLabel(trip: TripSummary | null) {
  if (!trip) return "your trip";
  return [trip.city, trip.country].filter(Boolean).join(", ") || "your trip";
}

function formatEventLabel(event: EventSummary | null) {
  if (!event) return "your event";
  return event.title || [event.city, event.country].filter(Boolean).join(", ") || "your event";
}

function formatHostingLabel(hosting: HostingSummary | null) {
  if (!hosting) return "hosting plan";
  return hosting.requestType === "offer_to_host" ? "host offer" : "hosting request";
}

function capitalizeLabel(value: string) {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatSyncLabel(sync: SyncSummary | null) {
  if (!sync?.syncType) return "sync";
  return sync.syncType.replaceAll("_", " ");
}

function formatContextTagLabel(value: string | null | undefined) {
  const key = (value ?? "").trim().toLowerCase();
  if (key === "travel" || key === "travelling" || key === "travel_together") return "travelling";
  if (key === "host" || key === "offer_hosting" || key === "hosting") return "offer hosting";
  if (key === "guest" || key === "request_hosting" || key === "stay_as_guest") return "request hosting";
  if (key === "practice") return "practice";
  if (key === "private_class" || key === "private class" || key === "private_lesson") return "private class";
  if (key === "social_dance") return "social dance";
  if (key === "event" || key === "festival" || key === "event_festival" || key === "workshop" || key === "competition") {
    return "event / festival";
  }
  if (key === "collaboration" || key === "content_video" || key === "collaborate") return "collaborate";
  return "recent interaction";
}

function formatSupportStatusLabel(value: string | null | undefined) {
  const key = (value ?? "").trim().toLowerCase();
  if (key === "resolved") return "Resolved";
  if (key === "dismissed") return "Dismissed";
  if (key === "needs_info") return "Needs info";
  if (key === "under_review") return "Under review";
  if (key === "reopen" || key === "reopened") return "Reopened";
  return "Open";
}

export function buildCtaPath(params: AppEmailParams) {
  switch (params.kind) {
    case "trip_request_accepted":
      return params.tripId ? `/messages?thread=trip%3A${params.tripId}` : "/activity?tab=trips";
    case "hosting_request_accepted":
      return "/activity?tab=hosting";
    case "reference_received":
      return "/references";
    case "reference_prompt_due":
      return params.actorUserId
        ? `/references?userId=${encodeURIComponent(params.actorUserId)}`
        : "/references";
    case "event_request_accepted":
    case "event_request_declined":
      return params.eventId ? `/events/${params.eventId}` : "/events";
    case "welcome_member":
      return "/events";
    case "pro_upgrade":
      return "/discover";
    case "support_case_received":
    case "support_case_updated":
      return params.supportClaimId ? `/support/cases/${params.supportClaimId}` : "/support";
    case "photo_reminder":
      return "/me/edit?need=photo";
    case "weekly_digest":
      return "/events";
    case "events_review":
      return "/admin/events/import?review=1";
  }
}

export function buildEmailCopy(params: {
  kind: AppEmailKind;
  actorName: string;
  trip: TripSummary | null;
  event: EventSummary | null;
  hosting: HostingSummary | null;
  sync: SyncSummary | null;
  contextTag?: string | null;
  promptDueAt?: string | null;
  promptExpiresAt?: string | null;
  activityTitle?: string | null;
  activityHappenedAt?: string | null;
  unreadCount?: number | null;
  ticketCode?: string | null;
  supportSubject?: string | null;
  supportStatus?: string | null;
  digestLines?: string[] | null;
  digestCity?: string | null;
}): EmailCopy {
  const tripLabel = formatTripLabel(params.trip);
  const eventLabel = formatEventLabel(params.event);
  const hostingLabel = formatHostingLabel(params.hosting);
  const syncLabel = formatSyncLabel(params.sync);
  const referenceContextLabel = formatContextTagLabel(params.contextTag);
  const promptDue = formatDateTime(params.promptDueAt);
  const promptExpires = formatDate(params.promptExpiresAt);
  const activityDate = formatDate(params.activityHappenedAt);
  const tripWindow =
    params.trip && (params.trip.startDate || params.trip.endDate)
      ? [formatDate(params.trip.startDate), formatDate(params.trip.endDate)].filter(Boolean).join(" to ")
      : null;
  const hostingWindow =
    params.hosting && (params.hosting.arrivalDate || params.hosting.departureDate)
      ? [formatDate(params.hosting.arrivalDate), formatDate(params.hosting.departureDate)].filter(Boolean).join(" to ")
      : null;
  const eventStart = formatDateTime(params.event?.startsAt, eventCoverTimeZone(params.event?.country));
  const syncStart = formatDateTime(params.sync?.scheduledAt);
  const unreadCount = Math.max(0, Math.round(params.unreadCount ?? 0));
  const supportStatus = formatSupportStatusLabel(params.supportStatus);
  const ticketCode = (params.ticketCode ?? "").trim();
  const supportSubject = params.supportSubject?.trim() || "Reference report";

  switch (params.kind) {
    case "trip_request_accepted": {
      const namedTripLabel = tripLabel !== "your trip" ? tripLabel : null;
      const tripIntro = tripWindow
        ? namedTripLabel
          ? `Your trip to ${namedTripLabel} is set for ${tripWindow}.`
          : `Your trip is set for ${tripWindow}.`
        : namedTripLabel
          ? `${params.actorName} confirmed your request to join ${namedTripLabel}.`
          : "Coordinate the details in your inbox thread.";
      return {
        eyebrow: "Trip Confirmed",
        subject: namedTripLabel
          ? `Your trip to ${namedTripLabel} was accepted`
          : "Your trip request was accepted",
        title: `${params.actorName} said yes`,
        intro: tripIntro,
        details: [],
        ctaLabel: "View trip",
        footerNote: "",
      };
    }
    case "hosting_request_accepted":
      return {
        eyebrow: "Hosting Accepted",
        subject: `Your ${hostingLabel} was accepted`,
        title: `${params.actorName} said yes`,
        intro: hostingWindow ? `Your stay is set for ${hostingWindow}.` : "Coordinate the details in your inbox thread.",
        details: [],
        ctaLabel: "Open hosting inbox",
        footerNote: "",
      };
    case "event_request_accepted":
      return {
        eyebrow: "You're In",
        subject: `You're in — ${eventLabel}`,
        title: "You're in",
        intro: eventStart ? `${params.actorName} approved your request. ${eventLabel} starts ${eventStart}.` : `${params.actorName} approved your request to join ${eventLabel}.`,
        details: [],
        ctaLabel: "Open event",
        footerNote: "",
      };
    case "event_request_declined":
      return {
        eyebrow: "Request Declined",
        subject: `Your request for ${eventLabel} was declined`,
        title: "Request declined",
        intro: `${params.actorName} couldn't approve your request for ${eventLabel} this time.`,
        details: [],
        ctaLabel: "Browse events",
        footerNote: "",
      };
    case "reference_received":
      return {
        eyebrow: "New Reference",
        subject: `${params.actorName} left you a reference`,
        title: "You got a reference",
        intro: "Read it and leave yours if you haven't yet.",
        details: [],
        ctaLabel: "Read reference",
        footerNote: "",
      };
    case "reference_prompt_due": {
      const activityLabel = params.activityTitle
        ? capitalizeLabel(params.activityTitle)
        : capitalizeLabel(referenceContextLabel);
      const details: string[] = [];
      if (activityDate) details.push(`${activityLabel} on ${activityDate}`);
      if (promptExpires) details.push(`Expires: ${promptExpires}`);
      return {
        eyebrow: "Reference Request",
        subject: `Leave a reference for ${params.actorName}`,
        title: "Leave a reference",
        intro: `Your ${activityLabel.toLowerCase()} with ${params.actorName} is eligible. References expire after 14 days.`,
        details,
        ctaLabel: "Leave a reference",
        footerNote: "",
      };
    }
    case "welcome_member":
      return {
        eyebrow: "Welcome to ConXion",
        subject: "You're in — welcome to ConXion",
        title: "Welcome to ConXion",
        intro: "You're in, and it's free while we're in beta. Here's what you can do right away:",
        details: [
          "See what's on in your city this week",
          "Find dancers by city and style, and connect",
          "Turn on your Dance Page: one link for your Instagram bio",
          "Plan a dance trip and see who else is going",
        ],
        detailStyle: "list",
        ctaLabel: "See events near you",
        footerNote: "",
        ctaHint: "Something broken or confusing? Reply to this email, I read everything. Yuri",
      };
    case "support_case_received":
      return {
        eyebrow: "Support Ticket",
        subject: ticketCode ? `[${ticketCode}] Request received` : "Support request received",
        title: ticketCode ? `Ticket ${ticketCode}` : "Request received",
        intro: `We received your report for "${supportSubject}". We'll review it shortly.`,
        details: [`Status: ${supportStatus}`],
        ctaLabel: "Open support",
        footerNote: "",
      };
    case "support_case_updated":
      return {
        eyebrow: "Support Update",
        subject: ticketCode ? `[${ticketCode}] Status updated` : "Support request updated",
        title: ticketCode ? `Ticket ${ticketCode} updated` : "Request updated",
        intro: `Your report for "${supportSubject}" is now ${(supportStatus ?? "updated").toLowerCase()}.`,
        details: [],
        ctaLabel: "Open support",
        footerNote: "",
      };
    case "photo_reminder":
      return {
        eyebrow: "Your profile",
        subject: "Add a photo so dancers recognize you",
        title: "One thing missing: your photo",
        intro:
          "A clear photo helps people recognize you at socials, and you'll need one to send connection requests or ask for hosting. It takes 30 seconds.",
        details: [],
        ctaLabel: "Add my photo",
        footerNote: "",
      };
    case "weekly_digest": {
      const city = (params.digestCity ?? "").trim() || "your city";
      const lines = params.digestLines ?? [];
      return {
        eyebrow: `This week in ${city}`,
        subject: `This week in ${city}: ${lines.length} dance event${lines.length === 1 ? "" : "s"}`,
        title: `Dancing in ${city} this week`,
        intro: "Here's what's on. Open an event to see the details and who's going.",
        details: lines,
        detailStyle: "list",
        ctaLabel: "See all events",
        footerNote: "",
      };
    }
    case "events_review": {
      const lines = params.digestLines ?? [];
      const total = params.unreadCount ?? lines.length;
      return {
        eyebrow: "Events to review",
        subject: `${total} new event${total === 1 ? "" : "s"} to review on ConXion`,
        title: `${total} new event${total === 1 ? "" : "s"} found this week`,
        intro: "The weekly collector found these. Nothing is live until you import it. Open a city, skip anything wrong, then import.",
        details: lines,
        detailStyle: "list",
        ctaLabel: "Review events",
        footerNote: "",
      };
    }
    case "pro_upgrade":
      return {
        eyebrow: "Plus Active",
        subject: "Welcome to ConXion Plus",
        title: "You're on Plus",
        intro: "Your new limits are active.",
        details: [
          "60 connection requests / month",
          "30 active chat threads / month",
          "10 hosting offers / month",
          "15 activity requests / month",
          "5 trips / month + 3 accepted",
          "5 events / month + unlimited invites",
          "15 teacher booking requests / month",
          "3 extra profile photos",
          "Appear before free users in Discover",
          "Private mode — hide from Discover and search",
        ],
        detailStyle: "list",
        ctaLabel: "Explore",
        footerLinkLabel: "View full plan details →",
        footerLinkUrl: "/pricing",
        ctaHint: "Manage your subscription in account settings →",
        ctaHintUrl: "/account-settings",
        footerNote: "",
        showFallbackLink: false,
      };
  }
}
