import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { DEFAULT_MODEL_BY_PROVIDER } from "@t3tools/contracts/model";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ModelManifest from "./ModelManifest.ts";
import { resolveClaudeModelCatalog, resolveClaudeModelSlug } from "./ClaudeModelCatalog.ts";

const REMOTE_UPDATED_AT = "2099-01-01T00:00:00Z";

const upstreamClaudeManifest = (): ModelManifest.ModelManifestData => ({
  ...ModelManifest.BUNDLED_MODEL_MANIFEST,
  updatedAt: REMOTE_UPDATED_AT,
  providers: {
    ...ModelManifest.BUNDLED_MODEL_MANIFEST.providers,
    claudeAgent: {
      ...ModelManifest.BUNDLED_MODEL_MANIFEST.providers!.claudeAgent!,
      defaults: { chat: "claude-opus-5-5" },
    },
  },
});

const REMOTE_MANIFEST: ModelManifest.ModelManifestData = {
  version: 1,
  updatedAt: REMOTE_UPDATED_AT,
  currentModels: {
    codex: ["remote-model"],
    claudeAgent: ["remote-agent-model"],
  },
};

const REMOTE_CLAUDE_MANIFEST: ModelManifest.ModelManifestData = {
  version: 1,
  updatedAt: REMOTE_UPDATED_AT,
  currentModels: {},
  providers: {
    claudeAgent: {
      profiles: {
        synthetic: {
          adapter: { claudeCode: { effortMap: { extreme: "high" } } },
        },
      },
      models: [
        {
          slug: "remote-only-model",
          name: "Remote Only Model",
          status: "current",
          profile: "synthetic",
        },
      ],
    },
  },
};

const remoteClaudeManifestWithCompatibility = (
  compatibility: unknown,
): ModelManifest.ModelManifestData => ({
  ...REMOTE_CLAUDE_MANIFEST,
  providers: {
    claudeAgent: {
      profiles: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.profiles,
      models: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.models.map((model) => ({
        ...model,
        adapter: { claudeCode: compatibility },
      })),
    },
  },
});

const INVALID_REMOTE_MANIFESTS: ReadonlyArray<ModelManifest.ModelManifestData> = [
  {
    ...REMOTE_CLAUDE_MANIFEST,
    providers: {
      claudeAgent: {
        profiles: {
          synthetic: {
            adapter: { claudeCode: { effortMap: { extreme: 123 } } },
          },
        },
        models: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.models,
      },
    },
  },
  {
    ...REMOTE_CLAUDE_MANIFEST,
    providers: {
      claudeAgent: {
        profiles: {},
        models: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.models,
      },
    },
  },
  {
    ...REMOTE_CLAUDE_MANIFEST,
    providers: {
      claudeAgent: {
        profiles: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.profiles,
        models: [
          ...REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.models,
          {
            slug: "remote-only-model",
            name: "Duplicate Remote Model",
            status: "current",
            profile: "synthetic",
          },
        ],
      },
    },
  },
  {
    ...REMOTE_CLAUDE_MANIFEST,
    providers: {
      claudeAgent: {
        defaults: { chat: "absent-model" },
        profiles: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.profiles,
        models: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.models,
      },
    },
  },
  remoteClaudeManifestWithCompatibility({ minVersion: "2.x" }),
  remoteClaudeManifestWithCompatibility({ maxVersionExclusive: "2.x" }),
  remoteClaudeManifestWithCompatibility({
    minVersion: "2.2",
    maxVersionExclusive: "2.1",
  }),
];

const layerHttpClient = (handler: () => Response) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => Effect.succeed(HttpClientResponse.fromWeb(request, handler()))),
  );

const layerService = (input: {
  readonly prefix: string;
  readonly response: () => Response;
  readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
}) =>
  ServerConfig.layerTest(process.cwd(), { prefix: input.prefix }).pipe(
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(ServerSettings.layerTest(input.settings ?? {})),
    Layer.provideMerge(layerHttpClient(input.response)),
  );

describe("resolveProviderCatalog", () => {
  it("keeps Fable as the Claude chat default and preserves selectable Opus selections", () => {
    const claude = ProviderDriverKind.make("claudeAgent");
    const providerCatalog = ModelManifest.resolveProviderCatalog(
      ModelManifest.BUNDLED_MODEL_MANIFEST,
      claude,
    );
    const catalog = resolveClaudeModelCatalog(providerCatalog ?? undefined);
    assert.strictEqual(
      resolveClaudeModelSlug(catalog, DEFAULT_MODEL_BY_PROVIDER[claude] ?? ""),
      "claude-fable-5-2",
    );
    assert.strictEqual(providerCatalog?.defaultChatModel, "claude-fable-5-2");
    assert.include(providerCatalog?.models.map((model) => model.slug) ?? [], "claude-opus-5-5");
    assert.strictEqual(resolveClaudeModelSlug(catalog, "claude-opus-5-5"), "claude-opus-5-5");
    assert.deepStrictEqual(
      catalog.models.filter(({ model }) => model.isDefault).map(({ model }) => model.slug),
      ["claude-fable-5-2"],
    );
  });

  it("keeps other provider defaults and falls back when a Claude catalog lacks Fable", () => {
    const claude = ProviderDriverKind.make("claudeAgent");
    const upstream = upstreamClaudeManifest();
    const source = upstream.providers!.claudeAgent!;
    const withoutFable = {
      ...upstream,
      providers: {
        claudeAgent: {
          ...source,
          models: source.models.filter((model) => model.slug !== "claude-fable-5-2"),
        },
      },
    };
    const fallback = ModelManifest.resolveProviderCatalog(withoutFable, claude);
    assert.strictEqual(fallback?.defaultChatModel, "claude-opus-5-5");
    assert.deepStrictEqual(
      resolveClaudeModelCatalog(fallback ?? undefined)
        .models.filter(({ model }) => model.isDefault)
        .map(({ model }) => model.slug),
      ["claude-opus-5-5"],
    );
    const other = ModelManifest.resolveProviderCatalog(
      { ...upstream, providers: { synthetic: source } },
      ProviderDriverKind.make("synthetic"),
    );
    assert.strictEqual(other?.defaultChatModel, "claude-opus-5-5");
  });
});

describe("ModelManifest service", () => {
  it.live("preserves the Claude default across refreshed and cached upstream manifests", () => {
    const upstream = upstreamClaudeManifest();
    const claude = ProviderDriverKind.make("claudeAgent");
    const assertDefault = (manifest: ModelManifest.ModelManifestData) => {
      // Store upstream data unchanged; apply preference only at the validated catalog boundary.
      assert.strictEqual(manifest.providers?.claudeAgent?.defaults?.chat, "claude-opus-5-5");
      const resolved = ModelManifest.resolveProviderCatalog(manifest, claude);
      assert.strictEqual(resolved?.defaultChatModel, "claude-fable-5-2");
      const catalog = resolveClaudeModelCatalog(resolved ?? undefined);
      assert.deepStrictEqual(
        catalog.models.filter(({ model }) => model.isDefault).map(({ model }) => model.slug),
        ["claude-fable-5-2"],
      );
      assert.include(resolved?.models.map((model) => model.slug) ?? [], "claude-opus-5-5");
      assert.strictEqual(resolveClaudeModelSlug(catalog, "claude-opus-5-5"), "claude-opus-5-5");
    };
    return Effect.gen(function* () {
      const service = yield* ModelManifest.make;
      assertDefault(yield* service.refresh);
      const rebooted = yield* ModelManifest.make;
      assertDefault(yield* rebooted.current);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerService({
          prefix: "model-manifest-claude-default-test",
          response: () => Response.json(upstream),
        }),
      ),
    );
  });

  it.effect("prefers a fetched manifest over the bundle and caches it to disk", () =>
    Effect.gen(function* () {
      const service = yield* ModelManifest.make;
      const refreshed = yield* service.refresh;
      assert.deepStrictEqual(refreshed, REMOTE_MANIFEST);

      const rebooted = yield* ModelManifest.make;
      assert.deepStrictEqual(yield* rebooted.current, REMOTE_MANIFEST);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerService({
          prefix: "model-manifest-fetch-test",
          response: () => Response.json(REMOTE_MANIFEST),
        }),
      ),
    ),
  );

  it.effect(
    "ignores older remote edits without replacing the current manifest or disk cache",
    () => {
      let remote = { ...REMOTE_MANIFEST, updatedAt: "2000-01-01T00:00:00Z" };
      return Effect.gen(function* () {
        const service = yield* ModelManifest.make;
        assert.deepStrictEqual(yield* service.refresh, ModelManifest.BUNDLED_MODEL_MANIFEST);
        assert.deepStrictEqual(yield* service.current, ModelManifest.BUNDLED_MODEL_MANIFEST);

        remote = { ...REMOTE_MANIFEST, updatedAt: REMOTE_UPDATED_AT };
        assert.deepStrictEqual(yield* service.forceRefresh, REMOTE_MANIFEST);
        remote = { ...REMOTE_MANIFEST, updatedAt: ModelManifest.BUNDLED_MODEL_MANIFEST.updatedAt! };
        assert.deepStrictEqual(yield* service.forceRefresh, REMOTE_MANIFEST);
        const rebooted = yield* ModelManifest.make;
        assert.deepStrictEqual(yield* rebooted.current, REMOTE_MANIFEST);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerService({
            prefix: "model-manifest-stale-fetch-test",
            response: () => Response.json(remote),
          }),
        ),
      );
    },
  );

  it.effect("preserves the last-good remote cache when later payloads are invalid", () => {
    let responseIndex = 0;
    const responses = [REMOTE_CLAUDE_MANIFEST, ...INVALID_REMOTE_MANIFESTS];

    return Effect.gen(function* () {
      const service = yield* ModelManifest.make;
      assert.deepStrictEqual(yield* service.refresh, REMOTE_CLAUDE_MANIFEST);

      for (const _invalid of INVALID_REMOTE_MANIFESTS) {
        yield* TestClock.adjust("1 hour");
        responseIndex += 1;
        assert.deepStrictEqual(yield* service.refresh, REMOTE_CLAUDE_MANIFEST);
      }

      const rebooted = yield* ModelManifest.make;
      assert.deepStrictEqual(yield* rebooted.current, REMOTE_CLAUDE_MANIFEST);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerService({
          prefix: "model-manifest-last-good-test",
          response: () => Response.json(responses[responseIndex]),
        }),
      ),
    );
  });

  it.effect("drops a disk cache of a manifest older than the bundled one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const cachePath = path.join(config.stateDir, "model-manifest.json");
      const { updatedAt: _undated, ...undatedManifest } = REMOTE_MANIFEST;
      for (const stale of [
        undatedManifest,
        { ...REMOTE_MANIFEST, updatedAt: "2000-01-01T00:00:00Z" },
        // The last bundle before Antigravity below 1.5 became broken.
        { ...REMOTE_MANIFEST, updatedAt: "2026-11-14T15:58:47Z" },
      ]) {
        yield* fs.writeFileString(
          cachePath,
          yield* ModelManifest.encodeManifestCache({ fetchedAtMs: 0, manifest: stale }),
        );
        const service = yield* ModelManifest.make;
        assert.deepStrictEqual(yield* service.current, ModelManifest.BUNDLED_MODEL_MANIFEST);
      }

      yield* fs.writeFileString(
        cachePath,
        yield* ModelManifest.encodeManifestCache({ fetchedAtMs: 0, manifest: REMOTE_MANIFEST }),
      );
      const later = yield* ModelManifest.make;
      assert.deepStrictEqual(yield* later.current, REMOTE_MANIFEST);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerService({
          prefix: "model-manifest-newer-bundle-test",
          response: () => Response.json(REMOTE_MANIFEST),
        }),
      ),
    ),
  );

  it.effect("does not fetch when provider update checks are disabled", () =>
    Effect.gen(function* () {
      let fetchCount = 0;
      const service = yield* ModelManifest.make.pipe(
        Effect.provide(
          layerHttpClient(() => {
            fetchCount += 1;
            return Response.json(REMOTE_MANIFEST);
          }),
        ),
      );
      assert.deepStrictEqual(yield* service.refresh, ModelManifest.BUNDLED_MODEL_MANIFEST);
      assert.deepStrictEqual(yield* service.forceRefresh, ModelManifest.BUNDLED_MODEL_MANIFEST);
      assert.strictEqual(fetchCount, 0);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerService({
          prefix: "model-manifest-optout-test",
          response: () => Response.json(REMOTE_MANIFEST),
          settings: { enableProviderUpdateChecks: false },
        }),
      ),
    ),
  );
});
