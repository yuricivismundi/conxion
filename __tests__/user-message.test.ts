import { describe, expect, it } from "vitest";
import { toUserMessage } from "@/lib/errors/user-message";

describe("toUserMessage", () => {
  it("translates database errors", () => {
    expect(toUserMessage('duplicate key value violates unique constraint "trips_no_duplicate_per_user"')).toBe("That already exists.");
    expect(toUserMessage('new row violates row-level security policy for table "trips"')).toMatch(/can't do that/);
    expect(toUserMessage('insert or update on table "x" violates foreign key constraint "x_fk"')).toMatch(/was removed/);
    expect(toUserMessage('null value in column "title" of relation "events" violates not-null constraint')).toMatch(/aren't valid/);
    expect(toUserMessage("JWT expired")).toMatch(/signed out/);
    expect(toUserMessage("Could not find the function public.cx_x(p uuid) in the schema cache")).toMatch(/being updated/);
  });

  it("translates network failures", () => {
    expect(toUserMessage("Failed to fetch")).toMatch(/No connection/);
    expect(toUserMessage("TypeError: Load failed")).toMatch(/No connection/);
  });

  it("keeps messages the app wrote for people", () => {
    const own = "Trip destination/dates are locked once requests exist. Close and create a new trip.";
    expect(toUserMessage(own)).toBe(own);
    expect(toUserMessage("Invite people from your network first.")).toBe("Invite people from your network first.");
  });

  it("has a fallback for empty messages", () => {
    expect(toUserMessage("")).toBe("Something went wrong. Try again.");
    expect(toUserMessage(null, "Could not save.")).toBe("Could not save.");
  });
});
