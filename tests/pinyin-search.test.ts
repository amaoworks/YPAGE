import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { charToPinyin, toPinyinForms } from "@/lib/pinyin";
import { searchApps } from "@/lib/search";
import { selectQuickApps } from "@/lib/client/usage";
import type { App } from "@/lib/db/schema";
import type { PortalGroup } from "@/lib/portal-types";

function makeApp(overrides: Partial<App> & { id: string; name: string }): App {
  return {
    groupId: "00000000-0000-4000-8000-000000000001",
    description: "",
    url: `https://${overrides.id}.example.com`,
    iconType: "favicon",
    iconValue: "",
    ssoEnabled: false,
    healthCheckEnabled: false,
    healthCheckUrl: null,
    openInNewTab: true,
    sortOrder: 0,
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
    ...overrides,
  };
}

describe("pinyin conversion", () => {
  it("converts common Chinese characters to full pinyin and initials", () => {
    assert.equal(charToPinyin("开"), "kai");
    assert.equal(charToPinyin("发"), "fa");
    assert.equal(charToPinyin("A"), "");

    assert.deepEqual(toPinyinForms("开发工具"), { full: "kaifagongju", initials: "kfgj" });
    assert.deepEqual(toPinyinForms("知识库"), { full: "zhishiku", initials: "zsk" });
    assert.deepEqual(toPinyinForms("监控告警"), { full: "jiankonggaojing", initials: "jkgj" });
    assert.deepEqual(toPinyinForms("数据库"), { full: "shujuku", initials: "sjk" });
    assert.deepEqual(toPinyinForms("论坛"), { full: "luntan", initials: "lt" });
    assert.deepEqual(toPinyinForms("绿色"), { full: "lvse", initials: "ls" });
    assert.deepEqual(toPinyinForms("YNotes知识库"), { full: "ynoteszhishiku", initials: "yzsk" });
    assert.deepEqual(toPinyinForms("GitHub"), { full: "github", initials: "github" });
  });
});

describe("pinyin and ranked search", () => {
  const groups: PortalGroup[] = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "开发工具",
      description: "",
      icon: "💻",
      sortOrder: 0,
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
      apps: [
        makeApp({
          id: "00000000-0000-4000-8000-000000000011",
          name: "个人知识库",
          description: "笔记与文档管理",
          url: "https://notes.example.com",
        }),
        makeApp({
          id: "00000000-0000-4000-8000-000000000012",
          name: "代码托管",
          description: "Git 仓库与 CI",
          url: "https://git.example.com",
        }),
        makeApp({
          id: "00000000-0000-4000-8000-000000000013",
          name: "Grafana 监控",
          description: "指标与日志看板",
          url: "https://metrics.example.com",
        }),
      ],
    },
  ];

  it("matches phrases, polyphones, aliases and mixed queries", () => {
    const names = ["银行", "音乐", "重庆", "小红书", "应用中心", "文档管理"];
    const apps = names.map((name, i) => makeApp({ name, id: String(i), aliases: i === 2 ? "山城 cqcity" : "" }));
    const catalog = [{ ...groups[0], apps }];
    for (const [i, query] of ["yinhang", "yinyue", "chongqing", "xiaohongshu", "yingyongzhongxin", "wdgl"].entries()) {
      assert.equal(searchApps(catalog, query)[0]?.name, names[i]);
    }
    assert.equal(searchApps(catalog, "yh")[0]?.name, "银行");
    assert.equal(searchApps(catalog, "cqcity 山城")[0]?.name, "重庆");
  });

  it("matches full pinyin, pinyin initials, and multi-token queries", () => {
    assert.equal(searchApps(groups, "zhishiku")[0]?.name, "个人知识库");
    assert.equal(searchApps(groups, "grzsk")[0]?.name, "个人知识库");
    assert.equal(searchApps(groups, "zsk")[0]?.name, "个人知识库");
    assert.equal(searchApps(groups, "dmtg")[0]?.name, "代码托管");
    assert.equal(searchApps(groups, "jk")[0]?.name, "Grafana 监控");
    assert.equal(searchApps(groups, "kfgj git")[0]?.name, "代码托管");
    assert.equal(searchApps(groups, "biji")[0]?.name, "个人知识库");
    assert.equal(searchApps(groups, "不存在的应用").length, 0);
  });

  it("ranks direct name matches above description matches", () => {
    const rankedGroups: PortalGroup[] = [
      {
        ...groups[0],
        apps: [
          makeApp({ id: "00000000-0000-4000-8000-000000000021", name: "Wiki", description: "包含监控文档" }),
          makeApp({ id: "00000000-0000-4000-8000-000000000022", name: "监控中心", description: "告警平台" }),
        ],
      },
    ];
    const results = searchApps(rankedGroups, "监控");
    assert.equal(results.length, 2);
    assert.equal(results[0].name, "监控中心");
    assert.equal(results[1].name, "Wiki");
  });
});

describe("quick & pinned app selection", () => {
  it("prioritizes pinned apps then sorts remaining by usage count and recency", () => {
    const a = makeApp({ id: "a", name: "A" });
    const b = makeApp({ id: "b", name: "B" });
    const c = makeApp({ id: "c", name: "C" });
    const d = makeApp({ id: "d", name: "D" });

    const quick = selectQuickApps(
      [a, b, c, d],
      ["c"],
      {
        a: { count: 2, lastUsed: 100 },
        b: { count: 5, lastUsed: 50 },
        c: { count: 1, lastUsed: 10 },
        d: { count: 2, lastUsed: 200 },
      },
      3,
    );
    assert.deepEqual(
      quick.map((entry) => [entry.app.id, entry.pinned]),
      [
        ["c", true],
        ["b", false],
        ["d", false],
      ],
    );
  });
});
