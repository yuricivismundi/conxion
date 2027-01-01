import { describe, expect, it } from "vitest";
import { activityNotificationCopy } from "@/lib/activities/types";

describe("activity notification wording", () => {
  it("names the person and says what they want", () => {
    expect(activityNotificationCopy("request_hosting", "received", "Test Joshi1", "QA note")).toEqual({
      title: "Test Joshi1 asked to stay with you",
      body: "QA note",
    });
    expect(activityNotificationCopy("private_class", "received", "Ana", "").body).toBe("Open the chat to reply.");
    expect(activityNotificationCopy("offer_hosting", "accepted", "Yuri Bucio").title).toBe("Yuri Bucio accepted your hosting offer");
    expect(activityNotificationCopy("request_hosting", "accepted", "Yuri Bucio").title).toBe("Yuri Bucio accepted your hosting request");
    expect(activityNotificationCopy("practice", "declined", null).title).toBe("Someone declined your practice request");
    expect(activityNotificationCopy("unknown_type", "cancelled", "Ana").title).toBe("Ana cancelled the collaboration request");
  });
});
