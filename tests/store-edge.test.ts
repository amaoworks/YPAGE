import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyAppReorder, applyGroupReorder } from "@/lib/order";
import {
  createApp,
  createGroup,
  exportBackup,
  importBackup,
  listApps,
  listGroups,
  reorderApps,
  reorderGroups,
  updateApp,
} from "@/lib/db/store";
import type { PortalGroup } from "@/lib/portal-types";

process.env.YPAGE_DB_PATH = ":memory:";

describe("optimistic local reorder helpers", () => {
  const sample: PortalGroup[] = [
    {
      id: "g1",
      name: "G1",
      description: "",
      icon: "",
      sortOrder: 0,
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
      apps: [
        {
          id: "a1",
          groupId: "g1",
          name: "A1",
          description: "",
          url: "https://a1.example.com",
          iconType: "favicon",
          iconValue: "",
          ssoEnabled: false,
          healthCheckEnabled: false,
          healthCheckUrl: null,
          openInNewTab: true,
          sortOrder: 0,
          createdAt: "2026-11-28T00:00:00.000Z",
          updatedAt: "2026-11-28T00:00:00.000Z",
        },
        {
          id: "a2",
          groupId: "g1",
          name: "A2",
          description: "",
          url: "https://a2.example.com",
          iconType: "favicon",
          iconValue: "",
          ssoEnabled: false,
          healthCheckEnabled: false,
          healthCheckUrl: null,
          openInNewTab: true,
          sortOrder: 1,
          createdAt: "2026-11-28T00:00:00.000Z",
          updatedAt: "2026-11-28T00:00:00.000Z",
        },
      ],
    },
    {
      id: "g2",
      name: "G2",
      description: "",
      icon: "",
      sortOrder: 1,
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
      apps: [],
    },
  ];

  it("reorders groups and updates sortOrder densely", () => {
    const next = applyGroupReorder(sample, "g2", 0);
    assert.deepEqual(next.map((g) => [g.id, g.sortOrder]), [["g2", 0], ["g1", 1]]);
  });

  it("reorders apps within and across groups", () => {
    const swapped = applyAppReorder(sample, "a2", "g1", 0);
    assert.deepEqual(swapped[0].apps.map((a) => [a.id, a.sortOrder]), [["a2", 0], ["a1", 1]]);

    const moved = applyAppReorder(sample, "a1", "g2", 0);
    assert.deepEqual(moved[0].apps.map((a) => [a.id, a.sortOrder]), [["a2", 0]]);
    assert.deepEqual(moved[1].apps.map((a) => [a.id, a.groupId, a.sortOrder]), [["a1", "g2", 0]]);
  });
});

describe("SQLite store edge cases & error handling", () => {
  it("rejects duplicate IDs, out-of-range orders, and invalid backup references with transactional rollback", () => {
    const g1 = createGroup({ name: "EdgeGroup1", description: "", icon: "" });
    const g2 = createGroup({ name: "EdgeGroup2", description: "", icon: "" });
    const a1 = createApp({
      groupId: g1.id,
      name: "EdgeApp1",
      description: "",
      url: "https://edge1.example.com",
      iconType: "favicon",
      iconValue: "",
      ssoEnabled: false,
      healthCheckEnabled: false,
      healthCheckUrl: null,
      openInNewTab: true,
    });

    assert.throws(() => reorderGroups([{ id: g1.id, sortOrder: 0 }, { id: g1.id, sortOrder: 1 }]), /重复/);
    assert.throws(() => reorderGroups([{ id: g1.id, sortOrder: 999 }]), /排序位置无效/);
    assert.throws(() => reorderApps([{ id: a1.id, sortOrder: 0 }, { id: a1.id, sortOrder: 1 }]), /重复/);
    assert.throws(() => reorderApps([{ id: a1.id, sortOrder: 50 }]), /排序位置无效/);

    // Moving an app via updateApp to another group places it at the end of the target group.
    const moved = updateApp(a1.id, { groupId: g2.id });
    assert.equal(moved.groupId, g2.id);
    assert.equal(moved.sortOrder, 0);

    // Invalid backup with dangling groupId must roll back completely without wiping existing data.
    const beforeGroups = listGroups().length;
    const beforeApps = listApps().length;
    const snapshot = exportBackup();
    assert.throws(
      () =>
        importBackup("replace", {
          ...snapshot,
          groups: [g1],
          apps: [{ ...a1, groupId: "00000000-0000-4000-8000-000000000999" }],
        }),
      /无效的分组引用/,
    );
    assert.equal(listGroups().length, beforeGroups);
    assert.equal(listApps().length, beforeApps);
  });
});
