import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { adjacentBeforeId, applyAppReorder, applyGroupReorder } from "@/lib/order";
import { appOrder, newApp, newGroup } from "@/lib/db/schema";
import {
  createApp,
  createGroup,
  deleteApp,
  deleteGroup,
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
    assert.deepEqual(applyGroupReorder(sample, "g2", "g1"), next);
    assert.deepEqual(next.map((g) => [g.id, g.sortOrder]), [["g2", 0], ["g1", 1]]);
  });

  it("reorders apps within and across groups", () => {
    const swapped = applyAppReorder(sample, "a2", "g1", 0);
    assert.deepEqual(applyAppReorder(sample, "a2", "g1", "a1"), swapped);
    assert.deepEqual(swapped[0].apps.map((a) => [a.id, a.sortOrder]), [["a2", 0], ["a1", 1]]);

    const moved = applyAppReorder(sample, "a1", "g2", null);
    assert.deepEqual(moved[0].apps.map((a) => [a.id, a.sortOrder]), [["a2", 0]]);
    assert.deepEqual(moved[1].apps.map((a) => [a.id, a.groupId, a.sortOrder]), [["a1", "g2", 0]]);
  });
});

describe("SQLite store edge cases & error handling", () => {
  it("orders visible apps relative to their neighbours whether a hidden delete commits or is undone", () => {
    const group = createGroup(newGroup.parse({ name: "Pending removal" }));
    const [a, b, c, d] = ["A", "B", "C", "D"].map((name) =>
      createApp(newApp.parse({ groupId: group.id, name, url: "https://example.org" })));
    const visibleIds = [b.id, c.id, d.id];
    const beforeId = adjacentBeforeId(visibleIds, b.id, 1);
    assert.ok(beforeId);
    assert.equal(beforeId, d.id);
    const ordered = applyAppReorder([{ ...group, apps: [a, b, c, d] }], b.id, group.id, beforeId);
    const move = appOrder.parse({ items: [{ id: b.id, beforeId }] }).items;
    reorderApps(move);
    assert.deepEqual(listApps(group.id).map(x => x.id), ordered[0].apps.map(x => x.id));
    assert.deepEqual(listApps(group.id).map(x => x.name), ["A", "C", "B", "D"]);
    deleteApp(a.id);
    reorderApps(move);
    assert.deepEqual(listApps(group.id).map(x => x.name), ["C", "B", "D"]);

    const other = createGroup(newGroup.parse({ name: "Cross-group move" }));
    reorderApps([{ id: c.id, groupId: other.id, beforeId: null }]);
    assert.throws(() => reorderApps([{ id: d.id, groupId: group.id, beforeId: c.id }]), /排序目标已变更/);
    reorderApps([{ id: d.id, groupId: other.id, beforeId: c.id }]);
    assert.deepEqual(listApps(other.id).map(x => x.name), ["D", "C"]);
    deleteGroup(group.id);
    deleteGroup(other.id);
  });

  it("places groups relative to a visible group while another group is pending deletion", () => {
    const [hidden, left, right, last] = ["hidden", "left", "right", "last"].map(name =>
      createGroup(newGroup.parse({ name })));
    reorderGroups([{ id: left.id, beforeId: last.id }]);
    assert.deepEqual(listGroups().slice(-4).map(x => x.id), [hidden.id, right.id, left.id, last.id]);
    deleteGroup(hidden.id, true);
    reorderGroups([{ id: right.id, beforeId: null }]);
    assert.deepEqual(listGroups().slice(-3).map(x => x.id), [left.id, last.id, right.id]);
  });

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
