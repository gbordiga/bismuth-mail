import { describe, expect, it, vi } from "vitest"
import { closeReason, registerCloseBlocker, registerCloseFlush } from "@/lib/close-guard"

describe("close guard", () => {
  it("reports nothing when no owner objects", async () => {
    expect(await closeReason()).toBeNull()
  })

  it("runs the last-chance work before reporting a reason", async () => {
    const order: string[] = []
    const offFlush = registerCloseFlush(() => {
      order.push("flush")
    })
    const offBlocker = registerCloseBlocker(() => {
      order.push("blocker")
      return "An email send is still running."
    })

    expect(await closeReason()).toBe("An email send is still running.")
    expect(order).toEqual(["flush", "blocker"])

    offFlush()
    offBlocker()
    expect(await closeReason()).toBeNull()
  })

  it("reports the first reason when several owners object", async () => {
    const offFirst = registerCloseBlocker(() => "first")
    const offSecond = registerCloseBlocker(() => "second")

    expect(await closeReason()).toBe("first")

    offFirst()
    expect(await closeReason()).toBe("second")
    offSecond()
    expect(await closeReason()).toBeNull()
  })

  it("waits for an asynchronous flush", async () => {
    let saved = false
    const off = registerCloseFlush(async () => {
      await Promise.resolve()
      saved = true
    })

    await closeReason()
    expect(saved).toBe(true)
    off()
  })

  it("does not let a failing flush block the close", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const off = registerCloseFlush(() => {
      throw new Error("disk full")
    })

    await expect(closeReason()).resolves.toBeNull()
    expect(warn).toHaveBeenCalled()
    off()
    warn.mockRestore()
  })
})
