<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { onMount, tick } from "svelte";
  import { _ } from "svelte-i18n";
  import PageHeader from "../../components/PageHeader.svelte";
  import LoadingSpinner from "../../components/LoadingSpinner.svelte";
  import Modal from "../../components/Modal.svelte";
  import { toast } from "../../../components/Toaster.svelte";
  import { permissionsStore } from "../../../features/auth/index.js";
  import {
    getSSOProviders,
    getSSOProviderCatalog,
    createSSOProvider,
    deleteSSOProvider,
    getSSOProvider,
    getSSOProviderCallbackUrl,
    updateSSOProvider,
    setGrenginProxy,
    validateSSOProvider,
    toggleSSOProviderStatus,
  } from "../../../api/admin/SSOProviders.js";
  import type {
    UpdateSSOProviderPayload,
    ValidateSSOProviderPayload,
  } from "../../../api/admin/SSOProviders.js";
  import type {
    SSOProvider,
    SSOProviderDetails,
    SSOProviderCatalog,
    SSOCatalogEntry,
    SSOProviderStatus,
  } from "../../types.js";

  /**
   * Move an element into the shared #modal-portal (appended to the document
   * body), out of #app. The Configure and Delete dialogs are the shared Modal,
   * which marks #app `inert` while open (Modal.svelte) — that would freeze a
   * lockout or switch dialog rendered inline in the page: it would paint but
   * ignore every click. The portal keeps these dialogs interactive and, at the
   * overlay's z-index, stacks them above the modal that raised them. The
   * #modal-portal palette declared in the style block themes them there.
   */
  function modalPortal(node: HTMLElement) {
    let target = document.getElementById("modal-portal");
    if (!target) {
      target = document.createElement("div");
      target.id = "modal-portal";
      target.style.position = "relative";
      target.style.zIndex = "1000";
      document.body.appendChild(target);
    }
    target.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  /**
   * Brand marks, per the Figma "Authentication" page. Azure and Google ship as
   * artwork under /public. Okta and Generic SAML have no licensed wordmark in
   * the repo, so the design gives them a tinted tile carrying a white glyph —
   * an identity of their own rather than the initials fallback they had.
   */
  const providerIcons: Record<string, string> = {
    azure: "/azure.svg",
    google: "/google.svg",
  };

  type BrandGlyph = "okta" | "saml";
  const providerGlyphs: Record<string, BrandGlyph> = {
    okta: "okta",
    saml: "saml",
  };

  /**
   * "View {provider} setup documentation". Only providers with a canonical
   * vendor guide get the link; the rest simply don't render one, which is
   * better than sending an admin to a generic spec page.
   */
  const PROVIDER_DOCS: Record<string, string> = {
    azure:
      "https://learn.microsoft.com/entra/identity-platform/quickstart-register-app",
    google:
      "https://developers.google.com/identity/openid-connect/openid-connect",
    okta: "https://developer.okta.com/docs/guides/implement-oauth-for-okta/main/",
  };

  /** What the API requests when a provider carries no explicit scope list. */
  const DEFAULT_SCOPES = ["openid", "email", "profile"];

  /** ".skel-card" — three placeholder rows, each with its own bar widths. */
  const SKELETON_WIDTHS = [
    ["60%", "85%"],
    ["50%", "70%"],
    ["65%", "75%"],
  ] as const;

  /** ".pills-group" shows three domain pills, then a "+N" overflow pill. */
  const MAX_DOMAIN_CHIPS = 3;

  /**
   * The Grengin SSO proxy is only ever offered for Google and Azure — the API
   * rejects it (400, code 6200) for any other provider, and the removed
   * `grengin_proxy_available` flag was only ever true for these two (doc 08).
   */
  const PROXY_PROVIDERS = ["google", "azure"];
  /** The sentinel client_id the API stores while a provider is on the proxy. */
  const PROXY_CLIENT_ID = "managed-by-grengin-proxy";

  function supportsProxy(providerKey: string): boolean {
    return PROXY_PROVIDERS.includes(providerKey);
  }

  /**
   * Whether a client_id is the customer's own credential (as opposed to empty
   * or the proxy sentinel). Turning the proxy on over one of these replaces it,
   * so it's the trigger for the "you'll lose your client" warning.
   */
  function hasOwnClient(clientId: string | undefined): boolean {
    const id = clientId?.trim();
    return Boolean(id) && id !== "<empty>" && id !== PROXY_CLIENT_ID;
  }

  /** Read an EditableField (or a plain string) down to its string value. */
  function fieldValue(
    field: string | { value?: string } | undefined | null,
  ): string {
    if (typeof field === "string") return field;
    return field?.value ?? "";
  }

  let providers = $state<SSOProvider[]>([]);
  /**
   * The provider catalog (doc 01) drives the Via Grengin / Direct grouping and
   * the Browse modal. Optional: a pre-Control-Hub backend has no catalog
   * endpoint, so this stays null and the page falls back to grouping saved
   * providers by `use_grengin_proxy`.
   */
  let catalog = $state<SSOProviderCatalog | null>(null);
  let browseOpen = $state(false);
  // doc 01 — the lockout alertdialog (6403): shown when disabling/deleting the
  // last sign-in method would lock every admin out.
  let lockoutOpen = $state(false);
  let lockoutName = $state("");
  // doc 08 — the switch confirmation: moving a provider from the Grengin proxy
  // to its own OAuth app turns the other mode off.
  let switchOpen = $state(false);
  let switchName = $state("");
  let isLoading = $state(false);
  let error = $state<string | null>(null);
  let pendingToggleId = $state<string | null>(null);

  let isConfirmOpen = $state(false);
  let providerToDelete = $state<SSOProvider | null>(null);
  let isDeleting = $state(false);

  let isEditOpen = $state(false);
  let editingProvider = $state<SSOProviderDetails | null>(null);
  let isEditLoading = $state(false);
  let isEditSaving = $state(false);
  let isValidating = $state(false);
  let editErrors = $state<Record<string, string>>({});
  let editTitle = $state("");
  /** Known from the list row, so the dialog header is right while loading. */
  let editProviderKey = $state("");

  let editForm = $state({
    name: "",
    client_id: "",
    client_secret: "",
    // Issuer / discovery URL for direct Keycloak/Okta/OIDC providers (doc 01).
    // Google/Microsoft carry a fixed issuer the API marks non-editable.
    issuer_url: "",
    tenant_id: "",
    is_enabled: false,
    allow_self_provisioning: false,
    allowed_domains: [] as string[],
    // Draft proxy mode for the Configure dialog. Flipping it only shows/hides
    // the credential fields; it's persisted on Save (doc 08 / ENGG-556).
    use_grengin_proxy: false,
    // doc 01 advanced options. PKCE is on and locked (the API refuses to turn
    // it off); email linking is on by default; the secret expiry is a free date.
    use_pkce: true,
    link_by_verified_email: true,
    client_secret_expires_at: "",
  });
  // The expiry date as loaded, so a save that didn't touch it leaves the stored
  // timestamp exactly as it is instead of rewriting it to midnight UTC.
  let loadedSecretExpiry = "";
  /** `required_fields` for the provider open in the dialog (catalog, doc 01). */
  let editRequiredFields = $state<string[]>([]);
  /** Whether the "Test connection" validate call is in flight. */
  let isTesting = $state(false);
  /** The last "Test connection" result, shown inline under the button. */
  let testResult = $state<{ valid: boolean; message: string } | null>(null);
  /** The redirect/callback URL to register at the IdP (doc 01, setup step 2). */
  let editRedirectUrl = $state("");
  /** Brief "Copied" acknowledgement on the redirect-URL copy button. */
  let callbackCopied = $state(false);
  /** ".adv-card" — the Advanced options disclosure (PKCE, email, expiry, scopes). */
  let advancedOpen = $state(false);
  /** True while a Save-as-draft is in flight, so only that button shows "Saving". */
  let isSavingDraft = $state(false);
  let clientSecretPreview = $state("");
  let isTenantFieldAvailable = $state(false);
  let showClientSecret = $state(false);
  let editClientIdInputEl = $state<HTMLInputElement | null>(null);

  /**
   * The Configure dialog doesn't close on a successful save any more: it swaps
   * its body for the "{Provider} connected and enabled" panel with the fields
   * read-only, and its footer for a single Close. The card list behind it is
   * refreshed at the same moment, so Close lands on up-to-date rows.
   */
  let editSaved = $state(false);
  /**
   * Whether the save actually enabled the provider. The design has no status
   * switch in this dialog, so its confirmation is unconditionally "connected
   * and enabled" — but AC10 keeps the switch, so a save can legitimately leave
   * the provider off, and the banner must not claim otherwise.
   */
  let savedEnabled = $state(false);

  /**
   * ".provider-card--editing" — allowed domains are edited in place on the
   * card now, not by opening the Configure dialog. The draft lives here so the
   * card can be cancelled without touching the provider.
   */
  let domainEditId = $state<string | null>(null);
  let domainEditLoading = $state(false);
  let domainEditSaving = $state(false);
  let domainDraft = $state<string[]>([]);
  let domainDraftInput = $state("");
  /**
   * PUT /admin/sso-providers/:id replaces the whole configuration, so editing
   * domains alone still has to send back every other field untouched. That
   * means reading the provider's detail payload first.
   */
  let domainEditSource = $state<SSOProviderDetails | null>(null);
  let domainInputEl = $state<HTMLInputElement | null>(null);

  const canManageSsoProviders = $derived(
    permissionsStore.canManageSsoProviders(),
  );

  /**
   * ".provider-desc" — the list API carries no blurb, so the copy is keyed off
   * the provider key. Anything outside this set falls back to the generic line
   * rather than a missing-key lookup.
   */
  const DESCRIBED_PROVIDERS = ["azure", "google", "okta", "saml"];

  function describeProvider(provider: SSOProvider): string {
    return describeProviderKey(provider.provider, provider.name);
  }

  /**
   * A provider the backend knows about but that carries no credentials yet gets
   * the blue "Configure" call to action instead of the enable toggle.
   */
  function isConfigured(provider: SSOProvider): boolean {
    const clientId = provider.client_id?.trim();
    return Boolean(clientId) && clientId !== "<empty>";
  }

  /** AC6 — the fixed scope list the dialog discloses. */
  const editScopes = $derived(editingProvider?.scopes?.length
    ? editingProvider.scopes
    : DEFAULT_SCOPES);

  /** AC7 — the vendor setup guide, when one exists for this provider. */
  const editDocsUrl = $derived(PROVIDER_DOCS[editProviderKey] ?? "");

  /** The saved proxy state of the provider open in the dialog (server truth). */
  const savedProxyOn = $derived(editingProvider?.use_grengin_proxy ?? false);
  /**
   * Whether the issuer URL is the admin's to enter — true for direct
   * Keycloak/Okta/OIDC, false for Google/Microsoft (fixed issuer) and on the
   * proxy. The detail endpoint marks it with `issuer_url.editable` (doc 01).
   */
  const issuerEditable = $derived(
    !editForm.use_grengin_proxy && (editingProvider?.issuer_url?.editable ?? false),
  );
  /** Whether the display name is editable (direct providers; doc 01). */
  const nameEditable = $derived(editingProvider?.name?.editable ?? false);
  /**
   * Warn before Save when the admin has switched a provider onto the proxy and
   * it still carries its own client — turning the proxy on replaces that client
   * and it can't be restored (doc 08).
   */
  const proxyReplacesClient = $derived(
    editForm.use_grengin_proxy &&
      !savedProxyOn &&
      hasOwnClient(editingProvider?.client_id.value),
  );

  /** The blurb under the provider name, reused as the Configure dialog's subtitle. */
  function describeProviderKey(key: string, name: string): string {
    if (DESCRIBED_PROVIDERS.includes(key)) {
      return $_(`admin.settings.oauthProviders.descriptions.${key}`);
    }
    return $_("admin.settings.oauthProviders.descriptions.generic", {
      values: { name },
    });
  }

  function visibleDomains(domains: string[]): string[] {
    return domains.slice(0, MAX_DOMAIN_CHIPS);
  }

  function overflowDomains(domains: string[]): string[] {
    return domains.slice(MAX_DOMAIN_CHIPS);
  }

  async function loadProviders() {
    if (isLoading) return;
    isLoading = true;
    error = null;

    try {
      // The catalog is additive (doc 01): load it alongside the providers, but
      // never let its absence fail the page — an older backend has no catalog
      // endpoint, and the grouping falls back to `use_grengin_proxy`.
      const [list, cat] = await Promise.all([
        getSSOProviders(),
        getSSOProviderCatalog().catch(() => null),
      ]);
      providers = list;
      // Fall back to the built-in catalog when the endpoint isn't there, so the
      // Browse modal still works against a pre-Control-Hub backend.
      catalog = cat ?? buildFallbackCatalog(list);
    } catch (err: any) {
      error =
        err?.message || $_("admin.settings.oauthProviders.messages.loadError");
    } finally {
      isLoading = false;
    }
  }

  /* ---------------------------------------------------------------------
     Control Hub layout (doc 01). Saved providers split into "Via Grengin"
     (the proxy group) and "Direct". The catalog says which group a provider
     belongs to; without it, `use_grengin_proxy` is the fallback signal.
     --------------------------------------------------------------------- */

  /** Whether the "Via Grengin" group is offered at all. */
  const proxyAvailable = $derived(
    catalog?.grengin_proxy_available ??
      providers.some((p) => p.use_grengin_proxy),
  );

  /** The catalog group a saved provider belongs to, from its own mode flag. */
  function providerGroup(provider: SSOProvider): "via_grengin" | "direct" {
    return provider.use_grengin_proxy ? "via_grengin" : "direct";
  }

  /**
   * The catalog card for a saved provider. The backend returns the *same*
   * `provider_id` on both the Direct and Via Grengin cards, so match on the
   * group too — otherwise a Direct provider picks up the proxy card (and its
   * required fields), and `.find` would group it under Via Grengin (doc 01).
   */
  function catalogEntryFor(provider: SSOProvider): SSOCatalogEntry | undefined {
    const group = providerGroup(provider);
    return catalog?.providers.find(
      (entry) => entry.provider_id === provider.id && entry.group === group,
    );
  }

  /** Grouping follows the saved provider's own proxy flag, not the catalog. */
  function isViaGrengin(provider: SSOProvider): boolean {
    return provider.use_grengin_proxy;
  }

  const viaProviders = $derived(providers.filter(isViaGrengin));
  const directProviders = $derived(providers.filter((p) => !isViaGrengin(p)));

  /**
   * The card's status chip. Prefers the backend `status` (doc 01): draft,
   * configured ("Ready to enable") or active. Falls back to deriving it when an
   * older backend omits `status` — no credentials is a draft, an enabled one is
   * "Active", a configured-but-off one is "Disabled".
   */
  type CardStatus = "active" | "ready" | "disabled" | "draft";
  function cardStatus(provider: SSOProvider): CardStatus {
    const status: SSOProviderStatus | undefined = provider.status;
    // doc 01 status badge: draft → "Draft", configured → "Ready to enable",
    // active → "Active". Fall back to deriving from credentials + is_enabled
    // when an older backend sends no `status`.
    if (status === "active") return "active";
    if (status === "draft") return "draft";
    if (status === "configured") return "ready";
    if (!isConfigured(provider)) return "draft";
    return provider.is_enabled ? "active" : "disabled";
  }

  function cardStatusLabel(provider: SSOProvider): string {
    const key = cardStatus(provider);
    return $_(`admin.settings.oauthProviders.status.${key}`);
  }

  /**
   * doc 01: a draft badge names the fields still to fill. Maps the API's
   * `missing_fields` to localized labels; empty when none (or not a draft).
   */
  function missingFieldsLabel(provider: SSOProvider): string {
    if (cardStatus(provider) !== "draft") return "";
    const fields = provider.missing_fields ?? [];
    if (!fields.length) return "";
    const names = fields.map((f) =>
      $_(`admin.settings.oauthProviders.fields.${f}`),
    );
    return $_("admin.settings.oauthProviders.status.missingFields", {
      values: { fields: names.join(", ") },
    });
  }

  /**
   * Health (doc 01) surfaces a provider that is set up but not signing people
   * in — an expired secret, a rejected client, a redirect mismatch. Absent or
   * "active" means nothing to show.
   */
  function providerAttention(provider: SSOProvider): string | null {
    const health = provider.health;
    if (!health || health.status === "active") return null;
    const reason = health.reason;
    if (reason) {
      const key = `admin.settings.oauthProviders.health.${reason}`;
      const copy = $_(key, {
        values: {
          redirect_url: provider.redirect_url ?? "",
          date: provider.client_secret_expires_at ?? "",
        },
      });
      // svelte-i18n returns the key itself when it's missing; fall back to the
      // server's English message rather than showing a raw key.
      if (copy !== key) return copy;
    }
    return health.message ?? null;
  }

  function providerAttentionTone(provider: SSOProvider): "error" | "warning" {
    return provider.health?.status === "error" ? "error" : "warning";
  }

  /* ---------------------------------------------------------------------
     Browse providers (doc 01). The catalog drives the modal. When the
     endpoint is unavailable (older backend), a built-in default catalog
     stands in so the modal still works — the same providers the product
     ships, with `provider_id` filled in from what's already saved.
     --------------------------------------------------------------------- */

  /** Provider metadata used only to build the fallback catalog. */
  const DEFAULT_CATALOG_PROVIDERS: Omit<SSOCatalogEntry, "provider_id">[] = [
    { provider: "google", name: "Google", group: "via_grengin", description: "Google accounts", coming_soon: false, required_fields: [] },
    { provider: "azure", name: "Microsoft", group: "via_grengin", description: "Work or school accounts", coming_soon: false, required_fields: [] },
    { provider: "google", name: "Google", group: "direct", description: "Google Workspace OAuth app", coming_soon: false, required_fields: ["client_id", "client_secret"] },
    { provider: "azure", name: "Microsoft Entra ID", group: "direct", description: "Your Azure app registration", coming_soon: false, required_fields: ["client_id", "client_secret", "issuer_url"] },
    { provider: "okta", name: "Okta", group: "direct", description: "Okta OIDC app", coming_soon: false, required_fields: ["client_id", "client_secret", "issuer_url"] },
    { provider: "keycloak", name: "Keycloak", group: "direct", description: "Self-hosted Keycloak realm", coming_soon: false, required_fields: ["client_id", "client_secret", "issuer_url"] },
    { provider: "oidc", name: "OpenID Connect", group: "direct", description: "Any OIDC provider", coming_soon: false, required_fields: ["client_id", "client_secret", "issuer_url"] },
    { provider: "saml", name: "SAML 2.0", group: "direct", description: "Any SAML identity provider", coming_soon: true, required_fields: [] },
  ];

  function buildFallbackCatalog(list: SSOProvider[]): SSOProviderCatalog {
    const providers = DEFAULT_CATALOG_PROVIDERS.map((entry) => {
      // A via_grengin entry pairs with a saved provider on the proxy; a direct
      // entry with one that runs its own app. Treat a missing proxy flag as
      // direct, so older provider records still match.
      const wantProxy = entry.group === "via_grengin";
      const saved = list.find(
        (p) =>
          p.provider === entry.provider &&
          (p.use_grengin_proxy === true) === wantProxy,
      );
      return { ...entry, provider_id: saved?.id };
    });
    return {
      deployment_type: "cloud",
      grengin_proxy_available: true,
      providers,
    };
  }

  let browseSearch = $state("");
  let browseFilter = $state<"all" | "via_grengin" | "direct">("all");
  let browseBusy = $state<string | null>(null);

  function openBrowse() {
    browseSearch = "";
    browseFilter = "all";
    browseOpen = true;
  }

  function closeBrowse() {
    browseOpen = false;
  }

  function handleBrowseKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (switchOpen) closeSwitch();
    else if (lockoutOpen) closeLockout();
    else if (browseOpen) closeBrowse();
  }

  /** Raise the lockout dialog (6403): this method is the last one admins use. */
  function openLockout(name: string) {
    lockoutName = name;
    lockoutOpen = true;
  }

  function closeLockout() {
    lockoutOpen = false;
  }

  /** From the lockout dialog, go straight to Browse to add another method. */
  function lockoutBrowse() {
    lockoutOpen = false;
    openBrowse();
  }

  function closeSwitch() {
    switchOpen = false;
  }

  function entryMatches(entry: SSOCatalogEntry): boolean {
    if (browseFilter !== "all" && entry.group !== browseFilter) return false;
    const q = browseSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      entry.name.toLowerCase().includes(q) ||
      entry.provider.toLowerCase().includes(q) ||
      entry.description.toLowerCase().includes(q)
    );
  }

  const browseVia = $derived(
    (catalog?.providers ?? []).filter(
      (e) => e.group === "via_grengin" && entryMatches(e),
    ),
  );
  const browseDirect = $derived(
    (catalog?.providers ?? []).filter(
      (e) => e.group === "direct" && entryMatches(e),
    ),
  );
  const browseCount = $derived(browseVia.length + browseDirect.length);
  const browseSearching = $derived(browseSearch.trim().length > 0);
  const showViaGroup = $derived(
    (catalog?.grengin_proxy_available ?? false) &&
      browseVia.length > 0 &&
      browseFilter !== "direct",
  );
  const showDirectGroup = $derived(
    browseDirect.length > 0 && browseFilter !== "via_grengin",
  );

  function entryAdded(entry: SSOCatalogEntry): boolean {
    // Both catalog cards for a saved provider carry its id, so only the card
    // whose mode matches how the provider is actually configured counts as
    // installed. The alternate card stays an "Add" that switches modes — it
    // reuses the same id (see addCatalogEntry), so it never creates a second
    // row and is never shown as a second installed provider (doc 01).
    if (!entry.provider_id) return false;
    const saved = providers.find((p) => p.id === entry.provider_id);
    return !!saved && providerGroup(saved) === entry.group;
  }

  /**
   * Add a provider from the catalog. One already saved opens its Configure
   * dialog; a new one is created as a draft, then its dialog opens so the admin
   * can finish setup.
   */
  async function addCatalogEntry(entry: SSOCatalogEntry) {
    if (entry.coming_soon || browseBusy) return;

    if (entry.provider_id) {
      const existing = providers.find((p) => p.id === entry.provider_id);
      closeBrowse();
      if (existing) openEditModal(existing);
      return;
    }

    browseBusy = entry.provider;
    try {
      const created = await createSSOProvider({
        provider: entry.provider,
        name: entry.name,
        save_as_draft: true,
        frontend_hosted_url: window.location.origin,
      });
      /* The create payload can't carry the proxy flag — the API's POST rejects
         `use_grengin_proxy` (doc 01). A via-Grengin card is the managed mode of
         the row, so flip the fresh draft onto the proxy with a follow-up PUT.
         That PUT must not carry `save_as_draft`: the API rejects it once the
         Direct draft exists (doc 08). Send the plain proxy toggle with the row
         left disabled instead. */
      if (entry.group === "via_grengin") {
        await setGrenginProxy(created.id, true, { is_enabled: false });
      }
      await loadProviders();
      toast.success(
        $_("admin.settings.oauthProviders.browse.addedToast", {
          values: { name: entry.name },
        }),
      );
      closeBrowse();
      const fresh = providers.find((p) => p.id === created.id);
      if (fresh) openEditModal(fresh);
    } catch (err: any) {
      toast.error(
        err?.message ||
          $_("admin.settings.oauthProviders.browse.addError", {
            values: { name: entry.name },
          }),
      );
      // The Direct draft may already exist when the proxy switch fails. Reload
      // so it surfaces as a resumable row rather than an invisible draft, and a
      // retry resumes it instead of creating a second one.
      await loadProviders();
    } finally {
      browseBusy = null;
    }
  }

  /**
   * Enable a Direct provider the way the Configure dialog does. The backend now
   * refuses a bare enable for a Direct provider and wants a fresh validation
   * token proving the stored config still signs people in (doc 01). Validate
   * with no secret — the API keeps the stored one, so the admin doesn't retype
   * it — then enable with the returned token. A successful `/validate` is not a
   * sign-in, so a failed one must never flip the switch on.
   */
  async function enableDirectProvider(provider: SSOProvider): Promise<void> {
    const details = await getSSOProvider(provider.id);
    const payload: ValidateSSOProviderPayload = {
      client_id: fieldValue(details.client_id),
      provider: fieldValue(details.provider),
      issuer_url: fieldValue(details.issuer_url),
      redirect_url: fieldValue(details.redirect_url),
      frontend_hosted_url: window.location.origin,
      use_pkce: details.use_pkce ?? true,
      link_by_verified_email: details.link_by_verified_email ?? true,
    };
    const tenantId = fieldValue(details.tenant_id);
    if (tenantId) payload.tenant_id = tenantId;

    const result = await validateSSOProvider(provider.id, payload);
    if (!result.valid) {
      throw new Error(
        result.message ||
          $_("admin.settings.oauthProviders.toasts.validationFailed"),
      );
    }
    await updateSSOProvider(provider.id, {
      is_enabled: true,
      validation_token: result.validation_token,
    });
  }

  async function toggleProvider(provider: SSOProvider): Promise<void> {
    if (isLoading || pendingToggleId) return;

    const nextState = !provider.is_enabled;
    pendingToggleId = provider.id;

    try {
      // Enabling a Direct provider runs the same validate → enable path as the
      // Configure dialog (doc 01). The proxy (Grengin manages its client) and
      // every disable path keep the plain toggle.
      if (nextState && !provider.use_grengin_proxy && isConfigured(provider)) {
        await enableDirectProvider(provider);
      } else {
        await toggleSSOProviderStatus(provider.id, nextState);
      }
      toast.success(
        $_("admin.settings.oauthProviders.toasts.statusUpdated", {
          values: {
            name: provider.name,
            status: nextState
              ? $_("admin.settings.oauthProviders.common.enabled")
              : $_("admin.settings.oauthProviders.common.disabled"),
          },
        }),
      );
    } catch (err: any) {
      // 6403 — turning this off would lock admins out: show the blocker, not a
      // toast, and leave the switch as it was (loadProviders resets it).
      if (err?.code === 6403) {
        openLockout(provider.name);
      } else {
        toast.error(
          err?.message ||
            $_("admin.settings.oauthProviders.toasts.statusUpdateError", {
              values: {
                action: nextState
                  ? $_("admin.settings.oauthProviders.common.enableVerb")
                  : $_("admin.settings.oauthProviders.common.disableVerb"),
                name: provider.name,
              },
            }),
        );
      }
    } finally {
      pendingToggleId = null;
      loadProviders();
    }
  }

  /* ---------------------------------------------------------------------
     Grengin SSO proxy (doc 08 / ENGG-556). The proxy is switched only inside
     the Configure dialog: the toggle drives which fields are shown, and Save
     sends the PUT for whichever mode is selected (see handleEditSubmit).
     --------------------------------------------------------------------- */

  /**
   * Map a PUT failure to the right surface: a 6307 field conflict pins an inline
   * error on the matching input; the proxy-verification and last-admin codes get
   * their own copy; everything else falls back to a toast (doc 08).
   */
  function handleUpdateError(err: any): void {
    const code = err?.code;
    const status = err?.status;
    const field = err?.params?.field;

    if (code === 6307 && typeof field === "string") {
      const known = ["client_id", "client_secret", "tenant_id"];
      if (known.includes(field)) {
        editErrors = {
          ...editErrors,
          [field]: $_("admin.settings.oauthProviders.proxy.errors.fieldConflict"),
        };
        return;
      }
      toast.error(
        $_("admin.settings.oauthProviders.proxy.errors.fieldConflict"),
      );
      return;
    }

    // doc 01 — 6405: the provider can't be enabled until required fields are
    // filled. `params.fields` is a comma list; highlight each one we render and
    // open Advanced if the gap is there, so the admin sees what's missing.
    if (code === 6405) {
      const raw = err?.params?.fields;
      const fields: string[] = Array.isArray(raw)
        ? raw.map(String)
        : typeof raw === "string"
          ? raw.split(",").map((f: string) => f.trim())
          : [];
      const known = [
        "client_id",
        "client_secret",
        "tenant_id",
        "client_secret_expires_at",
      ];
      const next: Record<string, string> = { ...editErrors };
      let mapped = false;
      for (const f of fields) {
        if (known.includes(f)) {
          next[f] = $_(
            "admin.settings.oauthProviders.setup.errors.fieldRequired",
          );
          mapped = true;
          if (f === "client_secret_expires_at") advancedOpen = true;
        }
      }
      editErrors = next;
      toast.error(
        err?.message ||
          $_("admin.settings.oauthProviders.setup.errors.setupIncomplete"),
      );
      if (mapped) return;
      return;
    }

    if (status === 503 || code === 6000) {
      toast.error($_("admin.settings.oauthProviders.proxy.errors.unreachable"));
      return;
    }
    if (code === 6403) {
      // Same blocker as the card toggle, raised from inside the Configure save.
      openLockout(editTitle);
      return;
    }
    if (status === 409) {
      toast.error(
        err?.message ||
          $_("admin.settings.oauthProviders.proxy.errors.lastAdmin"),
      );
      return;
    }
    toast.error(
      err?.message || $_("admin.settings.oauthProviders.toasts.updateError"),
    );
  }

  /**
   * When the admin turns the proxy off to move to their own OAuth app, clear the
   * managed placeholders so the client ID / secret / tenant start empty instead
   * of showing Grengin's sentinel values. A provider's own client (if it was on
   * its own app before toggling) is left untouched.
   */
  function onProxyToggle(): void {
    if (!editForm.use_grengin_proxy && !hasOwnClient(editForm.client_id)) {
      editForm.client_id = "";
      editForm.client_secret = "";
      if (editForm.tenant_id === "common") {
        editForm.tenant_id = "";
      }
      editErrors = {};
    }
    // doc 08 — moving a provider off the Grengin proxy onto its own app is a
    // mode switch: confirm it. Cancel puts the toggle back.
    if (!editForm.use_grengin_proxy && savedProxyOn) {
      switchName = editTitle;
      switchOpen = true;
    }
  }

  /** Undo the proxy→Direct switch: restore the managed mode and its fields. */
  function cancelSwitch() {
    switchOpen = false;
    editForm.use_grengin_proxy = true;
    editErrors = {};
  }

  function promptDelete(provider: SSOProvider) {
    if (isLoading || isDeleting) return;

    providerToDelete = provider;
    isConfirmOpen = true;
  }

  function closeModal() {
    providerToDelete = null;
    isConfirmOpen = false;
  }

  async function handleDeleteConfirmed() {
    if (isLoading || isDeleting || !providerToDelete) {
      return;
    }

    isDeleting = true;
    try {
      await deleteSSOProvider(providerToDelete.id);
      toast.success($_("admin.settings.oauthProviders.toasts.deleted"));
      closeModal();
      await loadProviders();
    } catch (err: any) {
      // 6403 — deleting this would remove the last sign-in method: block it.
      if (err?.code === 6403) {
        const name = providerToDelete?.name ?? "";
        closeModal();
        openLockout(name);
      } else {
        toast.error(
          err?.message ||
            $_("admin.settings.oauthProviders.toasts.deleteError"),
        );
      }
    } finally {
      isDeleting = false;
    }
  }

  async function openEditModal(provider: SSOProvider) {
    if (isLoading || isEditLoading || isEditSaving) return;

    editingProvider = null;
    editErrors = {};
    editForm = {
      name: "",
      client_id: "",
      client_secret: "",
      issuer_url: "",
      tenant_id: "",
      is_enabled: false,
      allow_self_provisioning: false,
      allowed_domains: [],
      use_grengin_proxy: false,
      use_pkce: true,
      link_by_verified_email: true,
      client_secret_expires_at: "",
    };
    loadedSecretExpiry = "";
    editTitle = provider.name;
    editProviderKey = provider.provider;
    editSaved = false;
    savedEnabled = false;
    advancedOpen = false;
    editRedirectUrl = "";
    callbackCopied = false;
    testResult = null;
    // The provider's required fields from the catalog drive which inputs are
    // marked required (doc 01). Empty when the catalog isn't loaded.
    editRequiredFields = catalogEntryFor(provider)?.required_fields ?? [];
    isEditOpen = true;
    isEditLoading = true;

    try {
      const data = await getSSOProvider(provider.id);
      editingProvider = data;
      clientSecretPreview = data.client_secret_preview?.value ?? "";
      isTenantFieldAvailable = data.provider.value === "azure";
      showClientSecret = false;

      editForm = {
        name:
          (typeof data.name === "string" ? data.name : data.name?.value) ||
          provider.name,
        client_id: data.client_id.value,
        client_secret: data.client_secret_preview?.value ?? "",
        issuer_url:
          typeof data.issuer_url === "string"
            ? data.issuer_url
            : (data.issuer_url?.value ?? ""),
        tenant_id:
          typeof data.tenant_id === "string"
            ? data.tenant_id
            : (data.tenant_id?.value ?? ""),
        is_enabled: data.is_enabled,
        allow_self_provisioning: data.jit_provisioning ?? false,
        allowed_domains: data.allowed_domains || [],
        use_grengin_proxy: data.use_grengin_proxy ?? false,
        // doc 01: fall back to the prototype defaults when the backend predates
        // these fields (PKCE on, email linking on, no secret expiry).
        use_pkce: data.use_pkce ?? true,
        link_by_verified_email: data.link_by_verified_email ?? true,
        client_secret_expires_at: data.client_secret_expires_at
          ? data.client_secret_expires_at.slice(0, 10)
          : "",
      };
      loadedSecretExpiry = editForm.client_secret_expires_at;
      editRedirectUrl =
        typeof data.redirect_url === "string"
          ? data.redirect_url
          : (data.redirect_url?.value ?? "");
      // doc 01 setup step 2: a direct provider that hasn't derived its redirect
      // URL yet still needs one to copy into the IdP. Ask the callback-url
      // endpoint for it, keyed off the slug and origin. Best-effort.
      if (!editRedirectUrl && !editForm.use_grengin_proxy) {
        try {
          const { redirect_url } = await getSSOProviderCallbackUrl(
            provider.provider,
            window.location.origin,
          );
          editRedirectUrl = redirect_url;
        } catch {
          /* no redirect URL to preview; the field just stays hidden */
        }
      }
      tick().then(() => {
        editClientIdInputEl?.focus();
        editClientIdInputEl?.select();
      });
    } catch (err: any) {
      toast.error(
        err?.message ||
          $_("admin.settings.oauthProviders.messages.loadProviderError"),
      );
      closeEditModal();
    } finally {
      isEditLoading = false;
    }
  }

  function closeEditModal() {
    editingProvider = null;
    isEditOpen = false;
    isTenantFieldAvailable = false;
    showClientSecret = false;
    editSaved = false;
    advancedOpen = false;
    callbackCopied = false;
    editErrors = {};
  }

  /** Copy the redirect URL to the clipboard, with a brief acknowledgement. */
  async function copyRedirectUrl() {
    if (!editRedirectUrl) return;
    try {
      await navigator.clipboard.writeText(editRedirectUrl);
      callbackCopied = true;
      setTimeout(() => (callbackCopied = false), 1600);
    } catch {
      toast.error($_("admin.settings.oauthProviders.setup.copyError"));
    }
  }

  function validateEditForm(): boolean {
    /* On the proxy there are no client ID, secret or tenant to validate — the
       dialog only edits domains, JIT and the enable switch. */
    if (editForm.use_grengin_proxy) {
      editErrors = {};
      return true;
    }

    const errors: Record<string, string> = {};
    const allowedPattern = /^[A-Za-z0-9_.\-]+$/;
    const clientId = editForm.client_id.trim();
    const clientSecret = editForm.client_secret.trim();

    /* The checks are exclusive: an empty field is *missing*, not *malformed*.
       Running the pattern unconditionally let "invalid characters" overwrite
       every "is required" message, since the empty string fails the pattern —
       so a blank field never got the inline error the design asks for. */
    // Client ID validation
    if (!clientId || !clientId.length || clientId === "<empty>") {
      errors.client_id = $_(
        "admin.settings.oauthProviders.validation.clientIdRequired",
      );
    } else if (!allowedPattern.test(clientId)) {
      errors.client_id = $_(
        "admin.settings.oauthProviders.validation.clientIdInvalid",
      );
    }

    // Client secret validation
    const isPreviewAvailable =
      clientSecretPreview &&
      clientSecretPreview.length &&
      clientSecretPreview !== "<empty>";
    const skipSecretValidation =
      isPreviewAvailable && clientSecretPreview === clientSecret;

    if (!skipSecretValidation) {
      if (!clientSecret || !clientSecret.length || clientSecret === "<empty>") {
        errors.client_secret = $_(
          "admin.settings.oauthProviders.validation.clientSecretRequired",
        );
      } else if (!allowedPattern.test(clientSecret)) {
        errors.client_secret = $_(
          "admin.settings.oauthProviders.validation.clientSecretInvalid",
        );
      }
    }

    if (isTenantFieldAvailable) {
      const tenantId = editForm.tenant_id.trim();
      if (!tenantId || !tenantId.length || tenantId === "<empty>") {
        errors.tenant_id = $_(
          "admin.settings.oauthProviders.validation.tenantIdRequired",
        );
      } else if (!allowedPattern.test(tenantId)) {
        errors.tenant_id = $_(
          "admin.settings.oauthProviders.validation.tenantIdInvalid",
        );
      }
    }

    /* The issuer is the admin's to enter only for direct Keycloak/Okta/OIDC
       (doc 01). When the field is shown it's required; a realm or discovery URL
       is free-form, so only emptiness is checked here (the API validates it). */
    if (issuerEditable) {
      const issuer = editForm.issuer_url.trim();
      if (!issuer.length || issuer === "<empty>") {
        errors.issuer_url = $_(
          "admin.settings.oauthProviders.validation.issuerUrlRequired",
        );
      }
    }

    editErrors = errors;
    return Object.keys(errors).length === 0;
  }

  /**
   * The validate/enable payload for the direct provider open in the dialog
   * (doc 01). The validation token covers the whole config, so the same fields
   * go to `validate` and to the enabling PUT. `secret` is sent only when the
   * admin re-entered it; otherwise the API keeps the stored secret.
   */
  function buildValidatePayload(secret?: string): ValidateSSOProviderPayload {
    const payload: ValidateSSOProviderPayload = {
      client_id: editForm.client_id.trim(),
      provider: editingProvider?.provider.value,
      issuer_url: issuerEditable
        ? editForm.issuer_url.trim()
        : (editingProvider?.issuer_url.value ?? ""),
      redirect_url: editingProvider?.redirect_url.value ?? editRedirectUrl,
      frontend_hosted_url: window.location.origin,
      use_pkce: editForm.use_pkce,
      link_by_verified_email: editForm.link_by_verified_email,
    };
    if (secret) payload.client_secret = secret;
    if (isTenantFieldAvailable) payload.tenant_id = editForm.tenant_id.trim();
    return payload;
  }

  /**
   * doc 01 "Test connection": validate the current config without enabling.
   * Runs the client-side checks first, then the validate call, and shows the
   * result inline. Only offered for a saved direct provider.
   */
  async function testConnection() {
    if (!editingProvider || isTesting || isEditSaving || isValidating) return;
    if (!validateEditForm()) return;

    const clientSecret = editForm.client_secret.trim();
    const secretChanged =
      clientSecret.length > 0 && clientSecret !== clientSecretPreview;

    isTesting = true;
    testResult = null;
    try {
      const result = await validateSSOProvider(
        editingProvider.id,
        buildValidatePayload(secretChanged ? clientSecret : undefined),
      );
      testResult = {
        valid: result.valid,
        message:
          result.message ||
          $_(
            result.valid
              ? "admin.settings.oauthProviders.setup.testPassed"
              : "admin.settings.oauthProviders.toasts.validationFailed",
          ),
      };
    } catch (err: any) {
      testResult = {
        valid: false,
        message:
          err?.message ||
          $_("admin.settings.oauthProviders.toasts.validationFailed"),
      };
    } finally {
      isTesting = false;
    }
  }

  async function handleEditSubmit(asDraft = false) {
    if (!editingProvider || isEditSaving || isValidating) {
      return;
    }
    // A draft can be incomplete (doc 01): save what's there without validating
    // or calling the provider. A normal save still runs the full checks.
    isSavingDraft = asDraft;
    if (!asDraft && !validateEditForm()) {
      return;
    }

    /* Saving in proxy mode: Grengin manages the client, so there's no
       validation step and no client ID / secret / tenant in the payload. The
       flag is always sent, so flipping the toggle on here also switches a
       provider that had its own app onto the proxy (doc 08). */
    if (editForm.use_grengin_proxy) {
      isEditSaving = true;
      try {
        const payload: UpdateSSOProviderPayload = {
          use_grengin_proxy: true,
          allowed_domains: editForm.allowed_domains.map((domain) =>
            domain.trim(),
          ),
          is_enabled: asDraft ? false : editForm.is_enabled,
          jit_provisioning: editForm.allow_self_provisioning,
          link_by_verified_email: editForm.link_by_verified_email,
        };
        if (asDraft) payload.save_as_draft = true;
        await updateSSOProvider(editingProvider.id, payload);
        editSaved = true;
        savedEnabled = asDraft ? false : editForm.is_enabled;
        await loadProviders();
      } catch (err: any) {
        handleUpdateError(err);
      } finally {
        isEditSaving = false;
        isSavingDraft = false;
      }
      return;
    }

    const clientSecret = editForm.client_secret.trim();
    const hasSecretChanged =
      clientSecret &&
      clientSecret.length > 0 &&
      clientSecret !== clientSecretPreview;
    const hasClientIdChanged =
      editForm.client_id.trim() !== editingProvider.client_id.value;
    const hasTenantIdChanged =
      isTenantFieldAvailable &&
      editForm.tenant_id.trim() !== (editingProvider.tenant_id?.value ?? "");
    const credentialsChanged =
      hasSecretChanged || hasClientIdChanged || hasTenantIdChanged;

    let validationToken: string | undefined;

    /* Validation (doc 01): a draft is saved as typed, with no provider
       round-trip, so it's skipped. Otherwise a direct provider is validated
       whenever it's about to be enabled — the enabling PUT needs a fresh
       validation token even when the admin didn't re-enter credentials this
       time (e.g. enabling a draft that was already configured) — and also
       whenever its credentials changed, so a disabled save with new secrets is
       still checked before it's stored. */
    const needsValidation =
      !asDraft && (editForm.is_enabled || credentialsChanged);
    if (needsValidation) {
      isValidating = true;
      try {
        const result = await validateSSOProvider(
          editingProvider.id,
          buildValidatePayload(hasSecretChanged ? clientSecret : undefined),
        );

        if (!result.valid) {
          toast.error(
            result.message ||
              $_("admin.settings.oauthProviders.toasts.validationFailed"),
          );
          return;
        }

        validationToken = result.validation_token;
      } catch (err: any) {
        toast.error(
          err?.message ||
            $_("admin.settings.oauthProviders.toasts.validationFailed"),
        );
        return;
      } finally {
        isValidating = false;
      }
    }

    isEditSaving = true;

    try {
      const payload: UpdateSSOProviderPayload = {
        client_id: editForm.client_id.trim(),
        allowed_domains: editForm.allowed_domains.map((domain) =>
          domain.trim(),
        ),
        is_enabled: asDraft ? false : editForm.is_enabled,
        jit_provisioning: editForm.allow_self_provisioning,
        use_pkce: editForm.use_pkce,
        link_by_verified_email: editForm.link_by_verified_email,
      };
      if (asDraft) payload.save_as_draft = true;
      // The date input gives YYYY-MM-DD; the API takes an RFC 3339 timestamp.
      const expiry = editForm.client_secret_expires_at;
      if (expiry !== loadedSecretExpiry) {
        payload.client_secret_expires_at = expiry ? `${expiry}T00:00:00Z` : null;
      }

      // Send the display name and issuer only when the admin can edit them, so
      // a managed (proxy / Google / Microsoft) provider's fixed values are left
      // untouched (doc 01).
      if (nameEditable && editForm.name.trim()) {
        payload.name = editForm.name.trim();
      }
      if (issuerEditable) {
        payload.issuer_url = editForm.issuer_url.trim();
      }

      if (isTenantFieldAvailable) {
        payload.tenant_id = editForm.tenant_id.trim();
      }

      if (hasSecretChanged) {
        payload.client_secret = clientSecret;
      }

      if (validationToken) {
        payload.validation_token = validationToken;
      }

      /* Was on the proxy, now saving with its own credentials: take it off the
         proxy explicitly. (New credentials do this on their own, but sending
         the flag keeps the intent clear and is accepted.) */
      if (savedProxyOn) {
        payload.use_grengin_proxy = false;
      }

      await updateSSOProvider(editingProvider.id, payload);
      /* The design replaces the toast-and-close flow with an inline confirmation:
         the dialog stays open, its fields go read-only, and the footer becomes a
         single Close. The list behind it is refreshed now so Close reveals the
         updated card rather than a stale one. */
      editSaved = true;
      savedEnabled = asDraft ? false : editForm.is_enabled;
      await loadProviders();
    } catch (err: any) {
      /* Switching to the customer's own app can trip a 6307 field conflict
         (e.g. a client ID without its secret) — map it to the input. */
      handleUpdateError(err);
    } finally {
      isEditSaving = false;
      isSavingDraft = false;
    }
  }

  /* ---------------------------------------------------------------------
     AC4 — allowed domains are edited in place on the provider card. The
     pencil no longer opens the Configure dialog.
     --------------------------------------------------------------------- */

  async function openDomainEditor(provider: SSOProvider) {
    if (domainEditLoading || domainEditSaving) return;

    domainEditId = provider.id;
    domainDraft = [...(provider.allowed_domains ?? [])];
    domainDraftInput = "";
    domainEditSource = null;
    domainEditLoading = true;

    try {
      domainEditSource = await getSSOProvider(provider.id);
      tick().then(() => domainInputEl?.focus());
    } catch (err: any) {
      toast.error(
        err?.message ||
          $_("admin.settings.oauthProviders.messages.loadProviderError"),
      );
      closeDomainEditor();
    } finally {
      domainEditLoading = false;
    }
  }

  function closeDomainEditor() {
    domainEditId = null;
    domainEditSource = null;
    domainDraft = [];
    domainDraftInput = "";
  }

  function addDraftDomain(value: string) {
    const trimmed = value.trim();
    if (!trimmed) return;
    if (!domainDraft.includes(trimmed)) {
      domainDraft = [...domainDraft, trimmed];
    }
    domainDraftInput = "";
  }

  function removeDraftDomain(domain: string) {
    domainDraft = domainDraft.filter((item) => item !== domain);
  }

  async function saveDomains() {
    if (!domainEditSource || domainEditSaving) return;

    /* A domain typed but not yet committed with Enter still counts — losing it
       on Save would silently drop what the admin just entered. */
    const pending = domainDraftInput.trim();
    const domains =
      pending && !domainDraft.includes(pending)
        ? [...domainDraft, pending]
        : domainDraft;

    const source = domainEditSource;
    domainEditSaving = true;

    try {
      const payload: UpdateSSOProviderPayload = {
        client_id: source.client_id.value,
        allowed_domains: domains.map((domain) => domain.trim()),
        is_enabled: source.is_enabled,
        jit_provisioning: source.jit_provisioning ?? false,
      };

      const tenantId = source.tenant_id?.value;
      if (tenantId) {
        payload.tenant_id = tenantId;
      }

      await updateSSOProvider(source.id, payload);
      toast.success($_("admin.settings.oauthProviders.toasts.updated"));
      closeDomainEditor();
      await loadProviders();
    } catch (err: any) {
      toast.error(
        err?.message || $_("admin.settings.oauthProviders.toasts.updateError"),
      );
    } finally {
      domainEditSaving = false;
    }
  }

  onMount(() => loadProviders());
</script>

<!-- ".cta-btn" / ".gear-btn" — the design swaps the old gear for octicon's
     tools mark on every configure control. Drawn at the source aspect ratio
     (10.5 x 12.87) so it doesn't smear inside the 14px slot. -->
{#snippet toolsGlyph(size = 14)}
  <svg
    width={(size * 10.5) / 12.8739}
    height={size}
    viewBox="0 0 10.5 12.8739"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M3.00388 1.31564C2.48135 1.67764 2.05447 2.16103 1.75988 2.72432C1.46528 3.28761 1.31176 3.91396 1.3125 4.54964C1.3125 5.94789 2.0405 7.17639 3.14125 7.87639C3.5945 8.16339 3.95413 8.68401 3.9305 9.31139V9.31839L3.787 12.2383C3.78426 12.3253 3.7642 12.411 3.728 12.4903C3.6918 12.5695 3.64018 12.6408 3.57615 12.6999C3.51212 12.759 3.43696 12.8047 3.35506 12.8345C3.27316 12.8642 3.18616 12.8773 3.09913 12.8731C3.01211 12.8688 2.92679 12.8473 2.84817 12.8098C2.76956 12.7722 2.6992 12.7193 2.64122 12.6543C2.58324 12.5893 2.53879 12.5133 2.51047 12.4309C2.48214 12.3485 2.47051 12.2613 2.47625 12.1744L2.61888 9.26064C2.62063 9.18626 2.57513 9.07164 2.43775 8.98414C1.6907 8.51024 1.07551 7.85524 0.64933 7.07998C0.223148 6.30471 -0.000209633 5.43432 0 4.54964C0.000116286 3.70424 0.204388 2.87137 0.595446 2.12185C0.986505 1.37234 1.55278 0.728345 2.24613 0.244636C2.4581 0.0917695 2.71137 0.00661691 2.97264 0.000370129C3.23391 -0.00587665 3.49096 0.0670746 3.71 0.209636C4.11425 0.468636 4.375 0.933261 4.375 1.45476V3.92226C4.375 3.99401 4.41088 4.06226 4.47125 4.10251L5.1275 4.54876C5.16367 4.57321 5.20634 4.58628 5.25 4.58628C5.29366 4.58628 5.33633 4.57321 5.3725 4.54876L6.02875 4.10251C6.05838 4.08249 6.08264 4.0555 6.09942 4.02393C6.1162 3.99235 6.12498 3.95714 6.125 3.92139V1.45476C6.125 0.933261 6.38575 0.468636 6.79 0.209636C7.00904 0.0670746 7.26609 -0.00587665 7.52736 0.000370129C7.78863 0.00661691 8.0419 0.0917695 8.25387 0.244636C8.94722 0.728345 9.5135 1.37234 9.90455 2.12185C10.2956 2.87137 10.4999 3.70424 10.5 4.54964C10.5002 5.43432 10.2769 6.30471 9.85067 7.07998C9.42449 7.85524 8.8093 8.51024 8.06225 8.98414C7.92487 9.07164 7.87937 9.18539 7.88112 9.25976L8.02375 12.1735C8.03069 12.2894 8.00685 12.405 7.95466 12.5087C7.90246 12.6124 7.82377 12.7004 7.72656 12.7639C7.62935 12.8273 7.51708 12.8639 7.40116 12.87C7.28523 12.876 7.16978 12.8513 7.0665 12.7983C6.96322 12.7446 6.87605 12.6645 6.81393 12.5661C6.75181 12.4677 6.71698 12.3546 6.713 12.2383L6.5695 9.31139C6.54588 8.68401 6.9055 8.16339 7.35875 7.87639C7.91925 7.52094 8.3808 7.02957 8.70052 6.44796C9.02024 5.86634 9.18776 5.21334 9.1875 4.54964C9.18824 3.91396 9.03472 3.28761 8.74012 2.72432C8.44553 2.16103 8.01865 1.67764 7.49613 1.31564C7.47513 1.33051 7.4375 1.37426 7.4375 1.45564V3.92139C7.43752 4.17131 7.37638 4.41744 7.25939 4.63829C7.14241 4.85914 6.97314 5.048 6.76637 5.18839L6.11012 5.63464C5.85637 5.80692 5.55672 5.89903 5.25 5.89903C4.94328 5.89903 4.64363 5.80692 4.38988 5.63464L3.73363 5.18839C3.52686 5.048 3.35759 4.85914 3.24061 4.63829C3.12362 4.41744 3.06248 4.17131 3.0625 3.92139V1.45476C3.0625 1.37426 3.02488 1.33051 3.00388 1.31564Z"
      fill="currentColor"
    />
  </svg>
{/snippet}

<!-- ".domains-content" — the pencil that opens the in-place domain editor. -->
{#snippet pencilGlyph()}
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
    <path
      d="M7.58344 12.2493H12.2505M12.352 3.97337C12.6604 3.66504 12.8337 3.24683 12.8338 2.81073C12.8339 2.37462 12.6606 1.95636 12.3523 1.64796C12.0439 1.33955 11.6257 1.16625 11.1895 1.1662C10.7534 1.16615 10.3351 1.33933 10.0266 1.64766L2.24076 9.43445C2.10531 9.56949 2.00514 9.73575 1.94907 9.91861L1.17841 12.4572C1.16334 12.5077 1.1622 12.5613 1.17512 12.6123C1.18804 12.6633 1.21454 12.7099 1.2518 12.7471C1.28906 12.7843 1.33571 12.8108 1.38677 12.8236C1.43784 12.8364 1.49143 12.8352 1.54186 12.8201L4.08134 12.0501C4.26404 11.9945 4.4303 11.895 4.56555 11.7602L12.352 3.97337Z"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
    />
  </svg>
{/snippet}

<!-- The two brand glyphs the design draws on a tinted tile (Okta, SAML). -->
{#snippet oktaGlyph()}
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <path
      d="M11.2502 6.74982L6.74982 11.2502M6.74982 6.74982L11.2502 11.2502M16.5006 9C16.5006 13.1425 13.1425 16.5006 9 16.5006C4.85753 16.5006 1.4994 13.1425 1.4994 9C1.4994 4.85753 4.85753 1.4994 9 1.4994C13.1425 1.4994 16.5006 4.85753 16.5006 9Z"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    />
  </svg>
{/snippet}

{#snippet samlGlyph()}
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path
      d="M12.916 6.24933L14.8327 8.166C14.9884 8.31869 15.1979 8.40421 15.416 8.40421C15.6341 8.40421 15.8436 8.31869 15.9993 8.166L17.7493 6.416C17.902 6.26023 17.9875 6.05079 17.9875 5.83267C17.9875 5.61454 17.902 5.40511 17.7493 5.24933L15.8327 3.33267M17.4993 1.666L9.49925 9.666M10.8327 12.916C10.8327 15.4473 8.78064 17.4993 6.24933 17.4993C3.71803 17.4993 1.666 15.4473 1.666 12.916C1.666 10.3847 3.71803 8.33267 6.24933 8.33267C8.78064 8.33267 10.8327 10.3847 10.8327 12.916Z"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    />
  </svg>
{/snippet}

<!-- Configure-dialog glyphs: the inline field error, the documentation link,
     the scopes disclosure chevron and its ticks. -->
{#snippet alertCircleGlyph()}
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
    <path
      d="M7 4.66648V7M7 9.33352H7.00583M12.8338 7C12.8338 10.2219 10.2219 12.8338 7 12.8338C3.77808 12.8338 1.1662 10.2219 1.1662 7C1.1662 3.77808 3.77808 1.1662 7 1.1662C10.2219 1.1662 12.8338 3.77808 12.8338 7Z"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    />
  </svg>
{/snippet}

{#snippet linkGlyph()}
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path
      d="M6.66677 8.66664C6.95307 9.04939 7.31834 9.36609 7.73781 9.59527C8.15727 9.82444 8.62111 9.96072 9.09787 9.99486C9.57464 10.029 10.0532 9.96022 10.501 9.79316C10.9488 9.6261 11.3555 9.36469 11.6934 9.02664L13.6934 7.02664C14.3006 6.39797 14.6366 5.55596 14.629 4.68197C14.6214 3.80798 14.2709 2.97194 13.6528 2.35391C13.0348 1.73588 12.1988 1.38532 11.3248 1.37773C10.4508 1.37013 9.60878 1.70611 8.98011 2.31331L7.83344 3.45331M9.33357 7.33348C9.04727 6.95073 8.682 6.63402 8.26254 6.40485C7.84308 6.17568 7.37923 6.0394 6.90247 6.00526C6.42571 5.97111 5.94718 6.0399 5.49934 6.20696C5.0515 6.37402 4.64483 6.63543 4.30691 6.97348L2.30691 8.97348C1.69971 9.60215 1.36373 10.4442 1.37133 11.3182C1.37892 12.1921 1.72948 13.0282 2.34751 13.6462C2.96554 14.2642 3.80158 14.6148 4.67557 14.6224C5.54956 14.63 6.39157 14.294 7.02024 13.6868L8.16024 12.5468"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    />
  </svg>
{/snippet}

{#snippet chevronGlyph()}
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
    <path
      d="M2.5 3.75L5 6.25L7.5 3.75"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    />
  </svg>
{/snippet}

{#snippet checkGlyph()}
  <svg width="14" height="10" viewBox="0 0 14 10" fill="none" aria-hidden="true">
    <path
      d="M11.6662 2.5L5.25017 7.083L2.3338 4.99982"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    />
  </svg>
{/snippet}

{#snippet userAddGlyph()}
  <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
    <path
      d="M9.375 11.875C9.375 10.4937 7.69625 9.375 5.625 9.375C3.55375 9.375 1.875 10.4937 1.875 11.875M11.875 10V8.125M11.875 8.125V6.25M11.875 8.125H10M11.875 8.125H13.75M5.625 7.5C4.96196 7.5 4.32607 7.23661 3.85723 6.76777C3.38839 6.29893 3.125 5.66304 3.125 5C3.125 4.33696 3.38839 3.70107 3.85723 3.23223C4.32607 2.76339 4.96196 2.5 5.625 2.5C6.28804 2.5 6.92393 2.76339 7.39277 3.23223C7.86161 3.70107 8.125 4.33696 8.125 5C8.125 5.66304 7.86161 6.29893 7.39277 6.76777C6.92393 7.23661 6.28804 7.5 5.625 7.5Z"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
{/snippet}

{#snippet powerGlyph()}
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M12 3v9M18.36 6.64a9 9 0 1 1-12.73 0"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
{/snippet}

<!-- ".left-brand" / the dialog header — one provider mark, three ways: the
     shipped artwork, the design's tinted tile for Okta and Generic SAML, and
     the initial as a last resort for a provider key we know nothing about. -->
{#snippet brandTile(provider: { provider: string; name: string })}
  {#if providerIcons[provider.provider]}
    <span class="logo-square logo-square--art">
      <img
        src={providerIcons[provider.provider]}
        alt={$_("admin.settings.oauthProviders.aria.providerLogoAlt", {
          values: { name: provider.name },
        })}
        loading="lazy"
      />
    </span>
  {:else if providerGlyphs[provider.provider]}
    <span
      class="logo-square logo-square--tile"
      data-brand={providerGlyphs[provider.provider]}
      aria-hidden="true"
    >
      {#if providerGlyphs[provider.provider] === "okta"}
        {@render oktaGlyph()}
      {:else}
        {@render samlGlyph()}
      {/if}
    </span>
  {:else}
    <span class="logo-square logo-square--initial" aria-hidden="true"
      >{provider.name.trim().charAt(0).toUpperCase()}</span
    >
  {/if}
{/snippet}

<!-- The alert triangle on the warning row and the empty/error card. -->
{#snippet alertGlyph(size = 22)}
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <path
      d="M12 9v4M12 17h.01"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
{/snippet}

<svelte:window onkeydown={handleBrowseKeydown} />

<div class="authorisation-container">
  <PageHeader
    title={$_("admin.settings.oauthProviders.pageTitle")}
    subtitle={$_("admin.settings.oauthProviders.subtitle")}
  >
    {#if canManageSsoProviders}
      <button class="browse-btn" type="button" onclick={openBrowse}>
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect x="2" y="2" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
          <rect x="9" y="2" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
          <rect x="2" y="9" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
          <rect x="9" y="9" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span>{$_("admin.settings.oauthProviders.actions.browseProviders")}</span>
      </button>
    {/if}
  </PageHeader>

  {#if isLoading}
    <!-- ".cards-list" — loading -->
    <div class="cards-list" aria-busy="true">
      {#each SKELETON_WIDTHS as widths, index (index)}
        <div class="skel-card" aria-hidden="true">
          <div class="skel-row">
            <span class="skel skel-icon"></span>
            <div class="skel-lines">
              <span class="skel skel-line" style:width={widths[0]}></span>
              <span class="skel skel-line" style:width={widths[1]}></span>
            </div>
          </div>
        </div>
      {/each}
      <span class="sr-only" role="status"
        >{$_("admin.settings.oauthProviders.messages.loading")}</span
      >
    </div>
  {:else if error}
    <!-- ".cards-list" — error -->
    <div class="cards-list">
      <div class="empty-card" role="alert">
        <span class="warning-icon-bg" aria-hidden="true">
          {@render alertGlyph()}
        </span>
        <div class="empty-text-group">
          <span class="empty-title"
            >{$_("admin.settings.oauthProviders.messages.errorTitle")}</span
          >
          <span class="empty-body">{error}</span>
        </div>
        <button class="cta-btn" type="button" onclick={() => loadProviders()}>
          <span>{$_("admin.settings.oauthProviders.actions.retry")}</span>
        </button>
      </div>
    </div>
  {:else if providers.length === 0}
    <!-- Empty state (doc 01): a dashed invitation to add the first method. -->
    <section class="auth-empty" aria-labelledby="auth-empty-h" role="status">
      <span class="auth-empty__tile" aria-hidden="true">
        <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
          <rect x="6" y="11" width="14" height="10" rx="2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M9 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </span>
      <h2 id="auth-empty-h">
        {$_("admin.settings.oauthProviders.messages.emptyTitle")}
      </h2>
      <p>{$_("admin.settings.oauthProviders.messages.empty")}</p>
      {#if canManageSsoProviders}
        <button class="auth-empty__cta" type="button" onclick={openBrowse}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" />
            <rect x="9" y="2" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" />
            <rect x="2" y="9" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" />
            <rect x="9" y="9" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" />
          </svg>
          {$_("admin.settings.oauthProviders.actions.browseProviders")}
        </button>
      {/if}
    </section>
  {:else}
    <!-- The saved providers, grouped into Via Grengin / Direct sections. -->
    {#snippet providerCard(provider: SSOProvider)}
      {@const configured = isConfigured(provider)}
      {@const unrestricted = !provider.allowed_domains?.length}
      {@const editingDomains = domainEditId === provider.id}
      {@const status = cardStatus(provider)}
      {@const attention = providerAttention(provider)}
        <article
          class="pcard"
          class:pcard--dashed={!configured}
          class:pcard--attention={attention}
          class:pcard--pending={pendingToggleId === provider.id}
          class:pcard--editing={editingDomains}
        >
          <div class="pcard-top">
            <span class="logo">{@render brandTile(provider)}</span>
            <div class="pinfo">
              <div class="pname-row">
                <h3 class="pname">{provider.name}</h3>
                {#if !editingDomains}
                  <span class="status status--{status}">
                    <span class="status__dot"></span>
                    {cardStatusLabel(provider)}
                  </span>
                  {#if missingFieldsLabel(provider)}
                    <span class="status-missing">{missingFieldsLabel(provider)}</span>
                  {/if}
                  {#if provider.use_grengin_proxy}
                    <!-- Read-only marker: the proxy is switched in the Configure
                         dialog, not here. -->
                    <span class="chip chip--managed">
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                        <path d="M1.5 8.5l3-3 2 2 4-4M8 3.5h2.5V6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
                      </svg>
                      {$_("admin.settings.oauthProviders.proxy.badge")}
                    </span>
                  {:else if configured}
                    <span class="chip chip--app">
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                        <circle cx="3.8" cy="8.2" r="2.3" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" />
                        <path d="M5.5 6.5l5-5M8.5 3.5l1.3 1.3" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" />
                      </svg>
                      {$_("admin.settings.oauthProviders.card.yourApp")}
                    </span>
                  {/if}
                {/if}
              </div>
              <p class="pdesc">{describeProvider(provider)}</p>
            </div>

            {#if canManageSsoProviders && !configured}
              <!-- No credentials yet: a dashed card with a Finish-setup call. -->
              <button
                class="btn-soft"
                type="button"
                onclick={() => openEditModal(provider)}
                disabled={isEditLoading}
              >
                {$_("admin.settings.oauthProviders.actions.finishSetup")}
              </button>
            {:else}
              <div class="pactions">
                {#if canManageSsoProviders}
                  <button
                    class="icon-sq"
                    type="button"
                    aria-label={$_(
                      "admin.settings.oauthProviders.aria.configureProvider",
                      { values: { name: provider.name } },
                    )}
                    onclick={() => openEditModal(provider)}
                    disabled={isEditLoading}
                  >
                    {@render toolsGlyph()}
                  </button>
                  <button
                    class="icon-sq icon-sq--danger"
                    type="button"
                    aria-label={$_(
                      "admin.settings.oauthProviders.aria.deleteProvider",
                      { values: { name: provider.name } },
                    )}
                    onclick={() => promptDelete(provider)}
                    disabled={isDeleting && providerToDelete?.id === provider.id}
                  >
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M3 4.5h10M6.3 4.5V3h3.4v1.5M4.3 4.5l.6 8.5h6.2l.6-8.5M6.8 7v4M9.2 7v4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                  </button>
                {/if}

                {#if canManageSsoProviders}
                  <label class="sw">
                    <input
                      type="checkbox"
                      checked={provider.is_enabled}
                      disabled={pendingToggleId !== null}
                      aria-label={$_(
                        "admin.settings.oauthProviders.aria.toggleProviderStatus",
                        { values: { name: provider.name } },
                      )}
                      onchange={() => toggleProvider(provider)}
                    />
                    <span class="sw__track"></span>
                    <span class="sw__label">
                      {provider.is_enabled
                        ? $_("admin.settings.oauthProviders.common.enabled")
                        : $_("admin.settings.oauthProviders.common.disabled")}
                    </span>
                  </label>
                {:else}
                  <span class="sw sw--readonly" data-on={provider.is_enabled}>
                    <span class="sw__track"></span>
                    <span class="sw__label">
                      {provider.is_enabled
                        ? $_("admin.settings.oauthProviders.common.enabled")
                        : $_("admin.settings.oauthProviders.common.disabled")}
                    </span>
                  </span>
                {/if}
              </div>
            {/if}
          </div>

          {#if attention}
            <!-- Health (doc 01): the provider is set up but not signing people
                 in. Tone follows health.status (error vs needs_attention). -->
            <div
              class="attention-strip attention-strip--{providerAttentionTone(
                provider,
              )}"
              role="status"
            >
              {@render alertGlyph(16)}
              <span>{attention}</span>
            </div>
          {/if}

          <!-- ".pdomains" — a live provider is the only one whose domain
               rules are actually gating anyone. -->
          {#if configured && provider.is_enabled}
            <div class="pdomains">
              <span class="label-caps"
                >{$_("admin.settings.oauthProviders.card.allowedDomains")}</span
              >
              {#if editingDomains}
                <!-- The draft, not the saved list: every chip is removable
                     until Save commits it. -->
                {#each domainDraft as domain (domain)}
                  <span class="dchip dchip--draft">
                    <span>{domain}</span>
                    <button
                      class="dchip__remove"
                      type="button"
                      aria-label={$_(
                        "admin.settings.oauthProviders.aria.removeDomain",
                        { values: { domain } },
                      )}
                      onclick={() => removeDraftDomain(domain)}
                      disabled={domainEditSaving}>&times;</button
                    >
                  </span>
                {/each}
                {#if domainDraft.length === 0}
                  <span class="dchip dchip--all"
                    >{$_("admin.settings.oauthProviders.card.allDomains")}</span
                  >
                {/if}
              {:else if provider.allowed_domains?.length}
                {#each visibleDomains(provider.allowed_domains) as domain (domain)}
                  <span class="dchip">{domain}</span>
                {/each}
                {#if overflowDomains(provider.allowed_domains).length}
                  {@const rest = overflowDomains(provider.allowed_domains)}
                  <span
                    class="dchip"
                    title={$_("admin.settings.oauthProviders.aria.moreDomains", {
                      values: { count: rest.length, domains: rest.join(", ") },
                    })}>+{rest.length}</span
                  >
                {/if}
              {:else}
                <span class="dchip dchip--all"
                  >{$_("admin.settings.oauthProviders.card.allDomains")}</span
                >
              {/if}
              {#if canManageSsoProviders}
                <!-- The link expands the editor in place instead of opening the
                     Configure dialog. -->
                <button
                  class="link"
                  type="button"
                  aria-label={$_(
                    "admin.settings.oauthProviders.aria.editDomains",
                    { values: { name: provider.name } },
                  )}
                  aria-expanded={editingDomains}
                  onclick={() =>
                    editingDomains
                      ? closeDomainEditor()
                      : openDomainEditor(provider)}
                  disabled={domainEditLoading || domainEditSaving}
                >
                  {$_("common.edit")}
                </button>
              {/if}
              {#if unrestricted && !editingDomains}
                <span class="warn-inline">
                  {@render alertGlyph(16)}
                  {$_("admin.settings.oauthProviders.card.unrestricted")}
                </span>
              {:else if editingDomains && domainDraft.length === 0}
                <span class="warn-inline">
                  {@render alertGlyph(16)}
                  {$_("admin.settings.oauthProviders.card.unrestricted")}
                </span>
              {/if}
            </div>

            {#if editingDomains}
              <div class="domain-editor">
                <input
                  class="domain-editor__input"
                  type="text"
                  bind:this={domainInputEl}
                  bind:value={domainDraftInput}
                  placeholder={$_(
                    "admin.settings.oauthProviders.domains.placeholder",
                  )}
                  disabled={domainEditLoading || domainEditSaving}
                  onkeydown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addDraftDomain(domainDraftInput);
                    }
                  }}
                />
                <div class="footer-actions">
                  <button
                    class="btn-cancel"
                    type="button"
                    onclick={closeDomainEditor}
                    disabled={domainEditSaving}
                  >
                    {$_("common.cancel")}
                  </button>
                  <button
                    class="btn-primary"
                    type="button"
                    onclick={saveDomains}
                    disabled={domainEditLoading || domainEditSaving}
                  >
                    {domainEditSaving
                      ? $_("admin.settings.oauthProviders.actions.saving")
                      : $_("common.save")}
                  </button>
                </div>
              </div>
            {/if}
          {/if}
        </article>
    {/snippet}

    <div class="auth-sections">
      {#if proxyAvailable && viaProviders.length}
        <section class="auth-section" aria-label={$_("admin.settings.oauthProviders.sections.viaGrengin")}>
          <div class="auth-section__head">
            <h2 class="auth-section__title">
              <span class="auth-section__tile auth-section__tile--via" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
                  <rect x="1" y="1" width="18" height="18" rx="1.5" stroke="currentColor" stroke-width="1.6" />
                  <path d="M3.6 13.2l3.4-3 2.6 2.2 4.6-5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
                  <path d="M11.6 7.4h2.8v2.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
              {$_("admin.settings.oauthProviders.sections.viaGrengin")}
            </h2>
            <span class="auth-section__meta">{$_("admin.settings.oauthProviders.sections.viaGrenginMeta")}</span>
          </div>
          <p class="auth-section__desc">{$_("admin.settings.oauthProviders.sections.viaGrenginDesc")}</p>
          <div class="cards-list">
            {#each viaProviders as provider (provider.id)}
              {@render providerCard(provider)}
            {/each}
          </div>
        </section>
      {/if}

      {#if directProviders.length}
        <section class="auth-section" aria-label={$_("admin.settings.oauthProviders.sections.direct")}>
          <div class="auth-section__head">
            <h2 class="auth-section__title">
              <span class="auth-section__tile auth-section__tile--direct" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <rect x="3" y="6.3" width="8" height="5.7" rx="1.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
                  <path d="M4.8 6.3V4.6a2.2 2.2 0 0 1 4.4 0v1.7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
              {$_("admin.settings.oauthProviders.sections.direct")}
            </h2>
          </div>
          <p class="auth-section__desc">{$_("admin.settings.oauthProviders.sections.directDesc")}</p>
          <div class="cards-list" data-tour="sso-providers">
            {#each directProviders as provider (provider.id)}
              {@render providerCard(provider)}
            {/each}
          </div>
        </section>
      {/if}
    </div>
  {/if}
  <!-- Browse providers (doc 01): the catalog, grouped Via Grengin / Direct. -->
  {#snippet addButton(entry: SSOCatalogEntry)}
    {#if entryAdded(entry)}
      <span class="act act--added">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M2 6.4l2.6 2.6L10 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        {$_("admin.settings.oauthProviders.browse.added")}
      </span>
    {:else}
      <button
        class="act act--add"
        type="button"
        onclick={() => addCatalogEntry(entry)}
        disabled={browseBusy !== null}
        aria-label={$_("admin.settings.oauthProviders.browse.addProvider", {
          values: { name: entry.name },
        })}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M6 1.5v9M1.5 6h9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        {$_("admin.settings.oauthProviders.browse.add")}
      </button>
    {/if}
  {/snippet}

  {#if browseOpen}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="bp-overlay"
      role="presentation"
      onclick={(e) => {
        if (e.target === e.currentTarget) closeBrowse();
      }}
    >
      <div
        class="bp-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bp-title"
      >
        <div class="bp-modal__rule" aria-hidden="true"></div>
        <div class="bp-head">
          <div>
            <h1 id="bp-title">
              {$_("admin.settings.oauthProviders.browse.title")}
            </h1>
            <p>{$_("admin.settings.oauthProviders.browse.subtitle")}</p>
          </div>
          <button
            class="bp-close"
            type="button"
            onclick={closeBrowse}
            aria-label={$_("admin.settings.oauthProviders.actions.close")}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
        </div>

        <div class="bp-body">
          <div class="bp-tools">
            <label class="bp-search">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="7.2" cy="7.2" r="4.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
                <path d="M13.5 13.5 10.7 10.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <input
                type="search"
                bind:value={browseSearch}
                placeholder={$_(
                  "admin.settings.oauthProviders.browse.searchPlaceholder",
                )}
                aria-label={$_(
                  "admin.settings.oauthProviders.browse.searchPlaceholder",
                )}
              />
            </label>
            <div
              class="seg"
              role="group"
              aria-label={$_("admin.settings.oauthProviders.browse.filterLabel")}
            >
              <button
                type="button"
                aria-pressed={browseFilter === "all"}
                onclick={() => (browseFilter = "all")}
              >
                {$_("admin.settings.oauthProviders.browse.filterAll")}
              </button>
              <button
                type="button"
                aria-pressed={browseFilter === "via_grengin"}
                onclick={() => (browseFilter = "via_grengin")}
              >
                {$_("admin.settings.oauthProviders.sections.viaGrengin")}
              </button>
              <button
                type="button"
                aria-pressed={browseFilter === "direct"}
                onclick={() => (browseFilter = "direct")}
              >
                {$_("admin.settings.oauthProviders.sections.direct")}
              </button>
            </div>
          </div>

          {#if browseSearching}
            <p class="bp-count">
              {$_("admin.settings.oauthProviders.browse.resultCount", {
                values: { count: browseCount },
              })}
            </p>
          {/if}

          {#if showViaGroup}
            <section class="bp-group">
              <div class="bp-group-head">
                <h2>{$_("admin.settings.oauthProviders.sections.viaGrengin")}</h2>
                <p>{$_("admin.settings.oauthProviders.browse.viaReady")}</p>
              </div>
              <div class="bp-grid2">
                {#each browseVia as entry (entry.group + entry.provider)}
                  <div class="vg-card">
                    <span class="logo">{@render brandTile(entry)}</span>
                    <div class="bp-card-text">
                      <div class="nm">{entry.name}</div>
                      <div class="ds">{entry.description}</div>
                    </div>
                    {@render addButton(entry)}
                  </div>
                {/each}
              </div>
            </section>
          {/if}

          {#if showDirectGroup}
            <section class="bp-group">
              <div class="bp-group-head">
                <h2>{$_("admin.settings.oauthProviders.sections.direct")}</h2>
                <p>{$_("admin.settings.oauthProviders.browse.directSetup")}</p>
              </div>
              <div class="bp-grid3" class:bp-grid3--searching={browseSearching}>
                {#each browseDirect as entry (entry.group + entry.provider)}
                  <div
                    class="d-card"
                    class:d-card--soon={entry.coming_soon}
                    class:d-card--added={entryAdded(entry)}
                  >
                    <div class="d-card__row">
                      <span class="logo">{@render brandTile(entry)}</span>
                      <span class="nm">{entry.name}</span>
                    </div>
                    <p class="ds">{entry.description}</p>
                    {#if entry.coming_soon}
                      <span class="soon-chip"
                        >{$_(
                          "admin.settings.oauthProviders.browse.comingSoon",
                        )}</span
                      >
                    {:else}
                      {@render addButton(entry)}
                    {/if}
                  </div>
                {/each}
              </div>
            </section>
          {/if}

          {#if browseCount === 0}
            <p class="bp-empty">
              {$_("admin.settings.oauthProviders.browse.noResults")}
            </p>
          {/if}

          <p class="bp-foot">
            {$_("admin.settings.oauthProviders.browse.cantFind")}
          </p>
        </div>
      </div>
    </div>
  {/if}

  <!-- doc 01 — lockout alertdialog (6403): the last way admins sign in. -->
  {#if lockoutOpen}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="auth-dialog-overlay"
      role="presentation"
      use:modalPortal
      onclick={(e) => {
        if (e.target === e.currentTarget) closeLockout();
      }}
    >
      <div
        class="auth-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="lockout-title"
        aria-describedby="lockout-desc"
      >
        <span class="auth-dialog__tile auth-dialog__tile--red" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <rect x="4.5" y="8.5" width="11" height="8" rx="1.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M7 8.5V6.6a3 3 0 0 1 6 0v1.9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
        <h1 id="lockout-title">
          {$_("admin.settings.oauthProviders.dialogs.lockout.title")}
        </h1>
        <p id="lockout-desc">
          {$_("admin.settings.oauthProviders.dialogs.lockout.body", {
            values: { name: lockoutName },
          })}
        </p>
        <div class="auth-dialog__box auth-dialog__box--danger">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 2.2 14.3 13H1.7z" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M8 6.5v3M8 11.3v.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>{$_("admin.settings.oauthProviders.dialogs.lockout.hint")}</span>
        </div>
        <div class="auth-dialog__actions">
          <button
            class="auth-dialog__ghost"
            type="button"
            onclick={closeLockout}
          >
            {$_("admin.settings.oauthProviders.actions.close")}
          </button>
          {#if canManageSsoProviders}
            <button
              class="auth-dialog__solid"
              type="button"
              onclick={lockoutBrowse}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="2" y="2" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" />
                <rect x="9" y="2" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" />
                <rect x="2" y="9" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" />
                <rect x="9" y="9" width="5" height="5" rx="1.2" stroke="currentColor" stroke-width="1.4" />
              </svg>
              {$_("admin.settings.oauthProviders.actions.browseProviders")}
            </button>
          {/if}
        </div>
      </div>
    </div>
  {/if}

  <!-- doc 08 — switch confirmation: proxy → own app turns the other mode off. -->
  {#if switchOpen}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="auth-dialog-overlay"
      role="presentation"
      use:modalPortal
      onclick={(e) => {
        if (e.target === e.currentTarget) cancelSwitch();
      }}
    >
      <div
        class="auth-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="switch-title"
        aria-describedby="switch-desc"
      >
        <span
          class="auth-dialog__tile auth-dialog__tile--amber"
          aria-hidden="true"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <path d="M4.5 7.2h11l-2.8-2.8M15.5 12.8h-11l2.8 2.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
        <h1 id="switch-title">
          {$_("admin.settings.oauthProviders.dialogs.switch.title", {
            values: { name: switchName },
          })}
        </h1>
        <p id="switch-desc">
          {$_("admin.settings.oauthProviders.dialogs.switch.body", {
            values: { name: switchName },
          })}
        </p>
        <div class="auth-dialog__box auth-dialog__box--info">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M8 7.3v3.6M8 5.2v.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>{$_("admin.settings.oauthProviders.dialogs.switch.hint")}</span>
        </div>
        <div class="auth-dialog__actions">
          <button
            class="auth-dialog__ghost"
            type="button"
            onclick={cancelSwitch}
          >
            {$_("common.cancel")}
          </button>
          <button
            class="auth-dialog__solid"
            type="button"
            onclick={closeSwitch}
          >
            {$_("admin.settings.oauthProviders.dialogs.switch.confirm")}
          </button>
        </div>
      </div>
    </div>
  {/if}

  <!-- Delete Confirmation Modal -->
  <Modal
    title={$_("admin.settings.oauthProviders.modals.confirmDeleteTitle")}
    isOpen={isConfirmOpen}
    onclose={closeModal}
    variant="access-control"
  >
    <p class="confirm-text">
      {$_("admin.settings.oauthProviders.modals.confirmDeleteMessage", {
        values: { name: providerToDelete?.name ?? "" },
      })}
    </p>

    {#snippet footer()}
      <span></span>
      <div class="footer-actions">
        <button
          class="btn-cancel"
          type="button"
          onclick={closeModal}
          disabled={isDeleting}
        >
          {$_("common.cancel")}
        </button>
        <button
          class="btn-danger"
          type="button"
          onclick={handleDeleteConfirmed}
          disabled={isDeleting}
        >
          {isDeleting
            ? $_("admin.settings.oauthProviders.actions.deleting")
            : $_("common.delete")}
        </button>
      </div>
    {/snippet}
  </Modal>

  <!-- ===== Configure dialog =====
       The design turns this into a guided setup: per-field help, inline
       validation, a disclosure of the scopes the provider will be asked for, a
       link to the vendor's own guide, and — after a successful save — a
       confirmation panel in place of the form. -->
  <Modal
    title={$_("admin.settings.oauthProviders.modals.editTitle", {
      values: {
        name:
          editTitle ||
          $_("admin.settings.oauthProviders.modals.providerFallback"),
      },
    })}
    subtitle={editProviderKey
      ? describeProviderKey(editProviderKey, editTitle)
      : undefined}
    isOpen={isEditOpen}
    onclose={closeEditModal}
    variant="access-control"
  >
    {#snippet headerIcon()}
      {@render brandTile({ provider: editProviderKey, name: editTitle })}
    {/snippet}

    {#if isEditLoading}
      <div class="edit-loading">
        <LoadingSpinner
          size="md"
          text={$_("admin.settings.oauthProviders.messages.loadingProvider")}
        />
      </div>
    {:else if editSaved}
      <!-- AC8 — the inline success state. The credentials stay on screen, read
           only, so the admin can see what was stored before closing. -->
      <div class="edit-form" role="status">
        <div class="success-banner">
          <span class="success-title"
            >{$_(
              savedEnabled
                ? "admin.settings.oauthProviders.success.title"
                : "admin.settings.oauthProviders.success.titleDisabled",
              { values: { name: editTitle } },
            )}</span
          >
          <span class="success-body"
            >{$_(
              savedEnabled
                ? "admin.settings.oauthProviders.success.body"
                : "admin.settings.oauthProviders.success.bodyDisabled",
            )}</span
          >
        </div>

        {#if editForm.use_grengin_proxy}
          <div class="field-group">
            <span class="field-label field-label--required"
              >{$_("admin.settings.oauthProviders.proxy.label")}</span
            >
            <div class="readonly-field">
              {$_("admin.settings.oauthProviders.proxy.badge")}
            </div>
          </div>
        {:else}
          <div class="field-group">
            <span class="field-label field-label--required"
              >{$_("admin.settings.oauthProviders.form.clientId")}</span
            >
            <div class="readonly-field">{editForm.client_id}</div>
          </div>

          <div class="field-group">
            <span class="field-label field-label--required"
              >{$_("admin.settings.oauthProviders.form.clientSecret")}</span
            >
            <div class="readonly-field">{"•".repeat(24)}</div>
          </div>
        {/if}

        {#if isTenantFieldAvailable}
          <div class="field-group">
            <span class="field-label field-label--required"
              >{$_("admin.settings.oauthProviders.form.tenantId")}</span
            >
            <div class="readonly-field">{editForm.tenant_id}</div>
          </div>
        {/if}
      </div>
    {:else}
      <form
        class="edit-form"
        id="oauth-edit-form"
        onsubmit={(e) => {
          e.preventDefault();
          handleEditSubmit();
        }}
      >
        <!-- Grengin SSO proxy switch — Google and Azure only. It just chooses
             which fields show; the mode is persisted on Save (handleEditSubmit). -->
        {#if supportsProxy(editProviderKey) && proxyAvailable}
          <div class="switch-field">
            <span class="switch-label-row">
              {@render powerGlyph()}
              <span class="switch-title"
                >{$_("admin.settings.oauthProviders.proxy.label")}</span
              >
              <span
                class="info-icon-btn"
                role="button"
                tabindex="0"
                aria-label={$_("admin.settings.oauthProviders.proxy.hint")}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="16" x2="12" y2="12" />
                  <line x1="12" y1="8" x2="12.01" y2="8" />
                </svg>
                <span class="info-tooltip"
                  >{$_("admin.settings.oauthProviders.proxy.hint")}</span
                >
              </span>
            </span>
            <label class="status-switch status-switch--lg">
              <input
                type="checkbox"
                bind:checked={editForm.use_grengin_proxy}
                onchange={onProxyToggle}
              />
              <span class="toggle"><span class="toggle-thumb"></span></span>
              <span class="switch-state">
                {editForm.use_grengin_proxy
                  ? $_("admin.settings.oauthProviders.common.enabled")
                  : $_("admin.settings.oauthProviders.common.disabled")}
              </span>
            </label>
          </div>

          {#if editForm.use_grengin_proxy}
            <div class="proxy-notice" role="note">
              {@render alertCircleGlyph()}
              <span>{$_("admin.settings.oauthProviders.proxy.notice")}</span>
            </div>
          {/if}
          {#if proxyReplacesClient}
            <div class="proxy-notice proxy-notice--warn" role="alert">
              {@render alertGlyph(16)}
              <span
                >{$_("admin.settings.oauthProviders.proxy.replaceWarning")}</span
              >
            </div>
          {/if}
        {/if}

        {#if !editForm.use_grengin_proxy}
          {#if nameEditable}
            <div class="field-group">
              <label class="field-label" for="edit-name"
                >{$_("admin.settings.oauthProviders.form.name")}</label
              >
              <div class="input-wrapper">
                <input
                  id="edit-name"
                  type="text"
                  bind:value={editForm.name}
                  placeholder={$_(
                    "admin.settings.oauthProviders.form.namePlaceholder",
                  )}
                />
              </div>
              <span class="field-hint"
                >{$_("admin.settings.oauthProviders.form.hints.name")}</span
              >
            </div>
          {/if}
          {#if editRedirectUrl}
            <div class="field-group">
              <span class="field-label"
                >{$_("admin.settings.oauthProviders.setup.redirectUrl")}</span
              >
              <div class="copy-field">
                <code class="copy-field__url">{editRedirectUrl}</code>
                <button
                  class="copy-field__btn"
                  type="button"
                  onclick={copyRedirectUrl}
                  aria-label={$_(
                    "admin.settings.oauthProviders.setup.copyRedirectUrl",
                  )}
                >
                  {#if callbackCopied}
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                      <path d="M2.5 7.3l2.7 2.7L11.5 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                    {$_("admin.settings.oauthProviders.setup.copied")}
                  {:else}
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                      <rect x="3.2" y="3.2" width="7" height="7" rx="1.4" stroke="currentColor" stroke-width="1.3" />
                      <path d="M2 8.6V2.4A1 1 0 0 1 3 1.4h5.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
                    </svg>
                    {$_("admin.settings.oauthProviders.setup.copy")}
                  {/if}
                </button>
              </div>
              <span class="field-hint"
                >{$_("admin.settings.oauthProviders.setup.redirectUrlHint")}</span
              >
            </div>
          {/if}
          <div class="field-group">
            <label class="field-label field-label--required" for="edit-client-id"
            >{$_("admin.settings.oauthProviders.form.clientId")}</label
          >
          <div
            class="input-wrapper"
            class:input-wrapper--error={editErrors.client_id}
          >
            <input
              id="edit-client-id"
              type="text"
              bind:this={editClientIdInputEl}
              bind:value={editForm.client_id}
              placeholder={$_(
                "admin.settings.oauthProviders.form.clientIdPlaceholder",
              )}
              aria-invalid={Boolean(editErrors.client_id)}
              aria-describedby={editErrors.client_id
                ? "edit-client-id-error"
                : "edit-client-id-hint"}
            />
          </div>
          {#if editErrors.client_id}
            <span class="field-error" id="edit-client-id-error">
              {@render alertCircleGlyph()}
              <span>{editErrors.client_id}</span>
            </span>
          {:else}
            <span class="field-hint" id="edit-client-id-hint"
              >{editProviderKey === "azure"
                ? $_("admin.settings.oauthProviders.form.hints.clientIdAzure")
                : $_("admin.settings.oauthProviders.form.hints.clientId")}</span
            >
          {/if}
        </div>

        <div class="field-group">
          <label
            class="field-label field-label--required"
            for="edit-client-secret"
            >{$_("admin.settings.oauthProviders.form.clientSecret")}</label
          >
          <div
            class="input-wrapper"
            class:input-wrapper--error={editErrors.client_secret}
          >
            <input
              id="edit-client-secret"
              type={showClientSecret ? "text" : "password"}
              bind:value={editForm.client_secret}
              placeholder={$_(
                "admin.settings.oauthProviders.form.clientSecretPlaceholder",
              )}
              aria-invalid={Boolean(editErrors.client_secret)}
              aria-describedby={editErrors.client_secret
                ? "edit-client-secret-error"
                : "edit-client-secret-hint"}
            />
            <button
              class="secret-toggle"
              type="button"
              aria-label={showClientSecret
                ? $_("admin.settings.oauthProviders.aria.hideClientSecret")
                : $_("admin.settings.oauthProviders.aria.showClientSecret")}
              onclick={() => (showClientSecret = !showClientSecret)}
            >
              {#if showClientSecret}
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path
                    d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"
                  />
                  <line x1="1" y1="1" x2="23" y2="23" />
                </svg>
              {:else}
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              {/if}
            </button>
          </div>
          {#if editErrors.client_secret}
            <span class="field-error" id="edit-client-secret-error">
              {@render alertCircleGlyph()}
              <span>{editErrors.client_secret}</span>
            </span>
          {:else}
            <span class="field-hint" id="edit-client-secret-hint"
              >{editProviderKey === "azure"
                ? $_(
                    "admin.settings.oauthProviders.form.hints.clientSecretAzure",
                  )
                : $_(
                    "admin.settings.oauthProviders.form.hints.clientSecret",
                  )}</span
            >
          {/if}
        </div>

        <!-- doc 01 — issuer / discovery URL. The admin's to enter for direct
             Keycloak/Okta/OIDC; hidden for Google/Microsoft (fixed issuer,
             marked non-editable by the detail endpoint) and on the proxy. -->
        {#if issuerEditable}
          <div class="field-group">
            <label
              class="field-label field-label--required"
              for="edit-issuer-url"
              >{$_("admin.settings.oauthProviders.form.issuerUrl")}</label
            >
            <div
              class="input-wrapper"
              class:input-wrapper--error={editErrors.issuer_url}
            >
              <input
                id="edit-issuer-url"
                type="text"
                bind:value={editForm.issuer_url}
                placeholder={$_(
                  "admin.settings.oauthProviders.form.issuerUrlPlaceholder",
                )}
                aria-invalid={Boolean(editErrors.issuer_url)}
                aria-describedby={editErrors.issuer_url
                  ? "edit-issuer-url-error"
                  : "edit-issuer-url-hint"}
              />
            </div>
            {#if editErrors.issuer_url}
              <span class="field-error" id="edit-issuer-url-error">
                {@render alertCircleGlyph()}
                <span>{editErrors.issuer_url}</span>
              </span>
            {:else}
              <span class="field-hint" id="edit-issuer-url-hint"
                >{$_("admin.settings.oauthProviders.form.hints.issuerUrl")}</span
              >
            {/if}
          </div>
        {/if}
        {/if}

        <!-- AC11 — the provider-specific required field sits directly under the
             client secret. On the proxy, Azure signs in through Microsoft's
             `common` endpoint, so the tenant is shown read-only (doc 08). -->
        {#if isTenantFieldAvailable}
          {#if editForm.use_grengin_proxy}
            <div class="field-group">
              <span class="field-label field-label--required"
                >{$_("admin.settings.oauthProviders.form.tenantId")}</span
              >
              <div class="readonly-field">
                {editForm.tenant_id || "common"}
              </div>
              <span class="field-hint"
                >{$_(
                  "admin.settings.oauthProviders.proxy.tenantManaged",
                )}</span
              >
            </div>
          {:else}
            <div class="field-group">
              <label
                class="field-label field-label--required"
                for="edit-tenant-id"
                >{$_("admin.settings.oauthProviders.form.tenantId")}</label
              >
              <div
                class="input-wrapper"
                class:input-wrapper--error={editErrors.tenant_id}
              >
                <input
                  id="edit-tenant-id"
                  type="text"
                  bind:value={editForm.tenant_id}
                  placeholder={$_(
                    "admin.settings.oauthProviders.form.tenantIdPlaceholder",
                  )}
                  aria-invalid={Boolean(editErrors.tenant_id)}
                  aria-describedby={editErrors.tenant_id
                    ? "edit-tenant-id-error"
                    : "edit-tenant-id-hint"}
                />
              </div>
              {#if editErrors.tenant_id}
                <span class="field-error" id="edit-tenant-id-error">
                  {@render alertCircleGlyph()}
                  <span>{editErrors.tenant_id}</span>
                </span>
              {:else}
                <span class="field-hint" id="edit-tenant-id-hint"
                  >{$_(
                    "admin.settings.oauthProviders.form.hints.tenantId",
                  )}</span
                >
              {/if}
            </div>
          {/if}
        {/if}

        <!-- doc 01 "Test connection": validate the config without enabling.
             Direct providers only — the proxy has no client to test. -->
        {#if !editForm.use_grengin_proxy}
          <div class="test-conn">
            <button
              class="btn-test"
              type="button"
              onclick={testConnection}
              disabled={isTesting || isEditSaving || isValidating || isEditLoading}
            >
              {isTesting
                ? $_("admin.settings.oauthProviders.actions.testing")
                : $_("admin.settings.oauthProviders.actions.testConnection")}
            </button>
            <span class="field-hint"
              >{$_("admin.settings.oauthProviders.setup.testConnectionHint")}</span
            >
            {#if testResult}
              <div
                class="test-result"
                class:test-result--ok={testResult.valid}
                class:test-result--fail={!testResult.valid}
                role="status"
              >
                {@render alertCircleGlyph()}
                <span>{testResult.message}</span>
              </div>
            {/if}
          </div>
        {/if}

        <!-- AC10 — both switches are retained, restyled to the new dialog's
             stacked "label row over control row" shape. -->
        <div class="switch-field">
          <span class="switch-label-row">
            {@render userAddGlyph()}
            <span class="switch-title"
              >{$_(
                "admin.settings.oauthProviders.selfProvisioning.label",
              )}</span
            >
            <span
              class="info-icon-btn"
              role="button"
              tabindex="0"
              aria-label={$_(
                "admin.settings.oauthProviders.selfProvisioning.hint",
              )}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="16" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12.01" y2="8" />
              </svg>
              <span class="info-tooltip"
                >{$_(
                  "admin.settings.oauthProviders.selfProvisioning.hint",
                )}</span
              >
            </span>
          </span>
          <label class="status-switch status-switch--lg">
            <input
              type="checkbox"
              bind:checked={editForm.allow_self_provisioning}
            />
            <span class="toggle"><span class="toggle-thumb"></span></span>
            <span class="switch-state">
              {editForm.allow_self_provisioning
                ? $_("admin.settings.oauthProviders.common.enabled")
                : $_("admin.settings.oauthProviders.common.disabled")}
            </span>
          </label>
        </div>

        <div class="switch-field">
          <span class="switch-label-row">
            {@render powerGlyph()}
            <span class="switch-title"
              >{$_("admin.settings.oauthProviders.form.status")}</span
            >
          </span>
          <label class="status-switch status-switch--lg">
            <input type="checkbox" bind:checked={editForm.is_enabled} />
            <span class="toggle"><span class="toggle-thumb"></span></span>
            <span class="switch-state">
              {editForm.is_enabled
                ? $_("admin.settings.oauthProviders.common.enabled")
                : $_("admin.settings.oauthProviders.common.disabled")}
            </span>
          </label>
        </div>

        <!-- AC7 -->
        {#if editDocsUrl}
          <a
            class="docs-link"
            href={editDocsUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            {@render linkGlyph()}
            <span
              >{$_("admin.settings.oauthProviders.docs.link", {
                values: { name: editTitle },
              })}</span
            >
          </a>
        {/if}

        <!-- doc 01 — Advanced options: PKCE, email linking, secret expiry, and
             the required scopes, behind one disclosure (AC6 + setup). -->
        <div class="scopes">
          <button
            class="scopes__trigger"
            type="button"
            aria-expanded={advancedOpen}
            aria-controls="edit-adv-panel"
            onclick={() => (advancedOpen = !advancedOpen)}
          >
            <span>{$_("admin.settings.oauthProviders.setup.advanced")}</span>
            <span
              class="scopes__chevron"
              class:scopes__chevron--open={advancedOpen}
              >{@render chevronGlyph()}</span
            >
          </button>
          {#if advancedOpen}
            <div class="scopes-card adv-card" id="edit-adv-panel">
              <div class="adv-row">
                <span class="adv-row__text">
                  <span class="adv-row__title"
                    >{$_("admin.settings.oauthProviders.setup.pkce")}</span
                  >
                  <span class="adv-row__desc"
                    >{$_("admin.settings.oauthProviders.setup.pkceHint")}</span
                  >
                </span>
                <!-- doc 01: PKCE is on and locked — the API refuses to turn it
                     off. The switch is shown disabled so the state is clear. -->
                <label class="status-switch status-switch--lg status-switch--locked">
                  <input
                    type="checkbox"
                    checked={editForm.use_pkce}
                    disabled
                    aria-readonly="true"
                  />
                  <span class="toggle"><span class="toggle-thumb"></span></span>
                  <span class="switch-state">
                    {$_("admin.settings.oauthProviders.setup.pkceLocked")}
                  </span>
                </label>
              </div>

              <div class="adv-row">
                <span class="adv-row__text">
                  <span class="adv-row__title"
                    >{$_("admin.settings.oauthProviders.setup.linkEmail")}</span
                  >
                  <span class="adv-row__desc"
                    >{$_(
                      "admin.settings.oauthProviders.setup.linkEmailHint",
                    )}</span
                  >
                </span>
                <label class="status-switch status-switch--lg">
                  <input
                    type="checkbox"
                    bind:checked={editForm.link_by_verified_email}
                  />
                  <span class="toggle"><span class="toggle-thumb"></span></span>
                  <span class="switch-state">
                    {editForm.link_by_verified_email
                      ? $_("admin.settings.oauthProviders.common.enabled")
                      : $_("admin.settings.oauthProviders.common.disabled")}
                  </span>
                </label>
              </div>

              {#if !editForm.use_grengin_proxy}
                <div
                  class="field-group adv-field"
                  class:adv-field--error={editErrors.client_secret_expires_at}
                >
                  <label class="field-label" for="edit-secret-expiry"
                    >{$_(
                      "admin.settings.oauthProviders.setup.secretExpiry",
                    )}</label
                  >
                  <div
                    class="input-wrapper"
                    class:input-wrapper--error={editErrors.client_secret_expires_at}
                  >
                    <input
                      id="edit-secret-expiry"
                      type="date"
                      bind:value={editForm.client_secret_expires_at}
                    />
                  </div>
                  {#if editErrors.client_secret_expires_at}
                    <span class="field-error">
                      {@render alertCircleGlyph()}
                      <span>{editErrors.client_secret_expires_at}</span>
                    </span>
                  {:else}
                    <span class="field-hint"
                      >{$_(
                        "admin.settings.oauthProviders.setup.secretExpiryHint",
                      )}</span
                    >
                  {/if}
                </div>
              {/if}

              <div class="adv-scopes">
                <span class="label-caps"
                  >{$_("admin.settings.oauthProviders.scopes.trigger")}</span
                >
                <div class="adv-scopes__list">
                  {#each editScopes as scope (scope)}
                    <span class="scope-item">
                      <span class="scope-check">{@render checkGlyph()}</span>
                      <span class="scope-name">{scope}</span>
                    </span>
                  {/each}
                </div>
                <span class="scopes-note"
                  >{$_("admin.settings.oauthProviders.scopes.note")}</span
                >
              </div>
            </div>
          {/if}
        </div>
      </form>
    {/if}

    {#snippet footer()}
      <span></span>
      <div class="footer-actions">
        {#if editSaved}
          <button class="btn-cancel" type="button" onclick={closeEditModal}>
            {$_("admin.settings.oauthProviders.actions.close")}
          </button>
        {:else}
          <button
            class="btn-cancel"
            type="button"
            onclick={closeEditModal}
            disabled={isEditSaving || isValidating}
          >
            {$_("common.cancel")}
          </button>
          <button
            class="btn-draft"
            type="button"
            onclick={() => handleEditSubmit(true)}
            disabled={isEditSaving || isEditLoading || isValidating}
          >
            {isSavingDraft
              ? $_("admin.settings.oauthProviders.actions.saving")
              : $_("admin.settings.oauthProviders.actions.saveDraft")}
          </button>
          <button
            class="btn-primary"
            type="submit"
            form="oauth-edit-form"
            disabled={isEditSaving || isEditLoading || isValidating}
          >
            {isValidating
              ? $_("admin.settings.oauthProviders.actions.validating")
              : isEditSaving && !isSavingDraft
                ? $_("admin.settings.oauthProviders.actions.saving")
                : editForm.is_enabled
                  ? $_("admin.settings.oauthProviders.actions.saveEnable")
                  : $_("common.save")}
          </button>
        {/if}
      </div>
    {/snippet}
  </Modal>
</div>

<style>
  /* ===== authorisation.html, transcribed. Values the design carries that no
     --gx-* token already holds are declared locally below, not in app.css. ===== */

  /* The dialogs render in the shared #modal-portal, outside this page's
     container, so the palette is declared on both roots. The names are
     page-local, so nothing else can read them. */
  .authorisation-container,
  :global(#modal-portal) {
    /* ".provider-title" / ".pill" / ".empty-title" ink. */
    --oa-name: rgb(30, 41, 59);
    /* ".provider-desc" and the empty-card body. */
    --oa-body: rgb(100, 116, 139);
    /* ".status-word--inactive" and the modal's chip ink. */
    --oa-chip-fg: rgb(100, 116, 139);
    /* ".pills-label" and the resting ".status-dot". */
    --oa-muted: rgb(148, 163, 184);
    /* ".gear-btn" — a cool hairline, darker ink than the card body. */
    --oa-icon-ring: rgb(220, 229, 244);
    --oa-icon-fg: rgb(55, 65, 81);
    /* ".toggle--on" / ".toggle--off" and the labels that track them. */
    --oa-toggle-on: rgb(66, 122, 198);
    --oa-toggle-off: rgb(156, 163, 176);
    /* The delete control — a tinted square at rest, not on hover. */
    --oa-del-bg: rgb(253, 236, 239);
    --oa-del-fg: rgb(229, 72, 77);
    /* ".skel" — the loading cards' bars and their travelling sheen. */
    --oa-skel: rgb(241, 245, 249);
    --oa-skel-sheen: rgba(255, 255, 255, 0.6);
    /* ".logo-square--tile" — the two providers the design gives a solid mark. */
    --oa-tile-okta: rgb(0, 0, 0);
    --oa-tile-saml: rgb(148, 163, 184);
    /* ".docs-link" / ".scopes__trigger" — the dialog's two disclosure links. */
    --oa-link: rgb(59, 125, 216);
    /* ".field-hint" under each input. */
    --oa-hint: rgb(148, 163, 184);
    /* ".field-error" and the input it marks. */
    --oa-err: rgb(239, 68, 68);
    --oa-err-bg: rgb(254, 242, 242);
    /* ".success-banner" after a save lands. */
    --oa-ok: rgb(45, 144, 107);
    --oa-ok-bg: rgb(230, 246, 240);
    --oa-ok-ring: rgb(198, 246, 213);
    /* ".readonly-field" / ".scopes-card" — the two inert surfaces. */
    --oa-inert-bg: rgb(248, 250, 252);
    /* ".proxy-badge" — violet, so "managed by Grengin" reads as a platform
       marker rather than another blue status chip. */
    --oa-badge-fg: rgb(124, 58, 237);
    --oa-badge-bg: rgb(245, 243, 255);
    --oa-badge-ring: rgb(221, 214, 254);
    /* Control Hub (doc 01): section tiles, the Browse button, and the amber
       health strip. The Direct tile and button share the primary blue. */
    --oa-primary: rgb(66, 122, 198);
    --oa-primary-hover: rgb(53, 103, 176);
    --oa-via-fg: rgb(30, 122, 77);
    --oa-via-bg: rgb(230, 244, 237);
    --oa-direct-fg: rgb(61, 102, 173);
    --oa-direct-bg: rgb(232, 238, 250);
    --oa-warn-fg: rgb(122, 83, 0);
    --oa-warn-bg: rgb(253, 243, 220);
    --oa-warn-ring: rgb(240, 213, 138);
  }

  @media (prefers-color-scheme: dark) {
    .authorisation-container,
    :global(#modal-portal) {
      --oa-name: var(--gx-slate-900);
      --oa-body: var(--gx-slate-500);
      --oa-chip-fg: var(--gx-slate-600);
      --oa-muted: var(--gx-slate-400);
      --oa-icon-ring: var(--gx-hair);
      --oa-icon-fg: var(--gx-slate-600);
      --oa-toggle-on: rgb(112, 155, 218);
      --oa-toggle-off: var(--gx-slate-500);
      --oa-del-bg: rgba(229, 72, 77, 0.18);
      --oa-del-fg: #f08a83;
      --oa-skel: var(--gx-ring-soft);
      --oa-skel-sheen: rgba(255, 255, 255, 0.08);
      --oa-tile-okta: rgb(24, 24, 27);
      --oa-tile-saml: rgb(100, 116, 139);
      --oa-link: rgb(122, 168, 237);
      --oa-hint: var(--gx-slate-500);
      --oa-err: #f08a83;
      --oa-err-bg: rgba(239, 68, 68, 0.14);
      --oa-ok: rgb(52, 180, 96);
      --oa-ok-bg: rgba(45, 144, 107, 0.16);
      --oa-ok-ring: rgba(45, 144, 107, 0.34);
      --oa-inert-bg: var(--gx-ring-soft);
      --oa-badge-fg: rgb(183, 160, 253);
      --oa-badge-bg: rgba(124, 58, 237, 0.2);
      --oa-badge-ring: rgba(139, 92, 246, 0.38);
      --oa-primary: rgb(112, 155, 218);
      --oa-primary-hover: rgb(132, 172, 228);
      --oa-via-fg: rgb(72, 192, 136);
      --oa-via-bg: rgba(30, 122, 77, 0.18);
      --oa-direct-fg: rgb(122, 168, 237);
      --oa-direct-bg: rgba(66, 122, 198, 0.18);
      --oa-warn-fg: rgb(226, 183, 96);
      --oa-warn-bg: rgba(122, 83, 0, 0.2);
      --oa-warn-ring: rgba(240, 213, 138, 0.34);
    }
  }

  /* app.css paints every bare <button>/<input> as a glass pill — padding, a
     fill, a radius, an inset shadow, a lift on hover. Every control below is
     flat, so strip that once here and let each rule paint its own skin. */
  button {
    padding: 0;
    border: 0;
    border-radius: 0;
    background: none;
    box-shadow: none;
    color: inherit;
    font: inherit;
    line-height: normal;
    text-align: start;
    white-space: nowrap;
    cursor: pointer;
    transition: none;
  }

  button:hover {
    transform: none;
    box-shadow: none;
    background: none;
  }

  button:active {
    transform: none;
    box-shadow: none;
  }

  button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  input {
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 0;
    outline: none;
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    font-family: var(--gx-font);
    line-height: 100%;
  }

  input:focus {
    background: transparent;
    box-shadow: none;
  }

  /* ---------------- page shell (".main") ---------------- */
  .authorisation-container {
    display: flex;
    flex-direction: column;
    gap: 28px;
    height: 100%;
    width: 100%;
    background: var(--gx-page);
    padding: 32px;
    overflow-y: auto;
    font-family: var(--gx-font);
  }

  /* The design spaces the header from the cards with the column gap alone. */
  .authorisation-container :global(.page-header) {
    padding-bottom: 0;
  }

  /* ---------------- ".cards-list" ---------------- */
  .cards-list {
    display: flex;
    flex-direction: column;
    gap: 16px;
    align-self: stretch;
    flex-shrink: 0;
  }

  /* ---------------- ".provider-card" ---------------- */
  .provider-card {
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 24px;
    align-self: stretch;
  }

  .provider-card--pending {
    opacity: 0.65;
    pointer-events: none;
  }

  /* AC4 — the card expands in place to edit its domains: a wider gutter, a
     softer corner and a lift, so the open row reads as a panel rather than a
     taller row. */
  .provider-card--editing {
    border-radius: 16px;
    gap: 20px;
    padding: 24px 32px 28px;
    box-shadow:
      inset 0 0 0 1px var(--gx-hair),
      0 4px 6px rgba(0, 0, 0, 0.02);
  }

  .top-info {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    align-self: stretch;
    flex-wrap: wrap;
  }

  .left-brand {
    display: flex;
    gap: 16px;
    align-items: center;
    min-width: 0;
  }

  /* One 40px mark, three fills: shipped artwork inside a hairline tile, the
     design's solid tile for Okta and Generic SAML, and the initial for a
     provider key that has neither. */
  .logo-square {
    width: 40px;
    height: 40px;
    border-radius: 8px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .logo-square--art {
    padding: 8px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
  }

  .logo-square--art img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .logo-square--tile {
    color: #fff;
  }

  .logo-square--tile[data-brand="okta"] {
    background: var(--oa-tile-okta);
  }

  .logo-square--tile[data-brand="saml"] {
    background: var(--oa-tile-saml);
  }

  .logo-square--tile svg {
    display: block;
  }

  .logo-square--initial {
    background: var(--gx-ring-soft);
    font-weight: 700;
    font-size: 16px;
    line-height: 1;
    color: var(--oa-icon-fg);
  }

  .details {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .title-status {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }

  .provider-title {
    font-weight: 700;
    font-size: 16px;
    line-height: 100%;
    color: var(--oa-name);
  }

  .status-indicator {
    display: flex;
    gap: 4px;
    align-items: center;
  }

  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--oa-muted);
    flex-shrink: 0;
  }

  .status-word {
    font-weight: 600;
    font-size: 12px;
    line-height: 100%;
    color: var(--oa-chip-fg);
  }

  /* "Managed by Grengin proxy" — a quiet tinted pill beside the status, shown
     only while the provider is on the proxy. Read-only; the switch is in the
     Configure dialog. */
  .proxy-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--oa-badge-bg);
    border: 1px solid var(--oa-badge-ring);
    color: var(--oa-badge-fg);
    font-weight: 600;
    font-size: 11px;
    line-height: 1.4;
    white-space: nowrap;
  }

  .proxy-badge :global(svg) {
    width: 11px;
    height: 11px;
    flex: none;
  }

  .provider-desc {
    font-weight: 400;
    font-size: 13px;
    line-height: 1.35;
    color: var(--oa-body);
  }

  /* ---------------- right-hand controls ---------------- */
  .right-controls {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-shrink: 0;
  }

  /* ".gear-btn" — the square icon control, at rest a hairline on the card. */
  .gear-btn {
    width: 26px;
    height: 26px;
    border-radius: 8px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--oa-icon-ring);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--oa-icon-fg);
    flex-shrink: 0;
    transition:
      background-color 120ms ease,
      color 120ms ease;
  }

  .gear-btn svg {
    display: block;
  }

  .gear-btn:hover:not(:disabled) {
    background: var(--gx-ring-soft);
  }

  .gear-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  /* The pencil stays lit while its editor is open — it is the way back out. */
  .gear-btn--active {
    background: var(--gx-ring-soft);
    color: var(--gx-tx-chip-icon-fg);
  }

  .gear-btn--danger {
    color: var(--oa-del-fg);
    box-shadow: inset 0 0 0 1px var(--oa-del-bg);
  }

  .gear-btn--danger:hover:not(:disabled) {
    background: var(--oa-del-bg);
  }

  /* ".cta-btn" — "Configure" on a provider with no credentials yet, and the
     retry on the error card. */
  .cta-btn {
    height: 38px;
    border-radius: 8px;
    background: var(--gx-tx-chip-icon-fg);
    display: inline-flex;
    gap: 8px;
    padding: 10px 16px;
    align-items: center;
    flex-shrink: 0;
    color: #fff;
    transition: background-color 120ms ease;
  }

  .cta-btn:hover:not(:disabled) {
    background: var(--gx-ac-cta-hover);
  }

  .cta-btn:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .cta-btn svg {
    display: block;
  }

  .cta-btn span {
    font-weight: 600;
    font-size: 14px;
    line-height: 100%;
  }

  /* ".col-status" — the pill toggle plus its word. */
  .col-status {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .status-switch {
    display: inline-flex;
    gap: 8px;
    align-items: center;
    cursor: pointer;
  }

  .status-switch:has(input:disabled) {
    cursor: not-allowed;
    opacity: 0.6;
  }

  .status-switch input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  .toggle {
    width: 36px;
    height: 20px;
    border-radius: 10px;
    background: var(--oa-toggle-off);
    display: flex;
    padding: 2px;
    align-items: center;
    justify-content: flex-start;
    flex-shrink: 0;
    transition:
      background-color 120ms ease,
      justify-content 120ms ease;
  }

  .toggle-thumb {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #fff;
  }

  .status-switch input:checked + .toggle {
    background: var(--oa-toggle-on);
    justify-content: flex-end;
  }

  .status-switch input:focus-visible + .toggle {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .status-label {
    font-weight: 500;
    font-size: 13px;
    line-height: 100%;
    color: var(--oa-toggle-off);
  }

  /* ---------------- ".domains-row" ---------------- */
  .domains-row {
    border-top: 1px solid var(--gx-hair);
    padding-top: 16px;
    align-self: stretch;
  }

  /* The in-dialog "this provider is managed by Grengin" note, and its warning
     variant shown when turning the proxy on would replace an existing client. */
  .proxy-notice {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--oa-inert-bg);
    color: var(--oa-body);
    font-size: 12px;
    line-height: 1.4;
  }

  .proxy-notice :global(svg) {
    flex: none;
    margin-top: 1px;
    color: var(--oa-link);
  }

  .proxy-notice--warn {
    background: var(--oa-err-bg);
    color: var(--oa-err);
  }

  .proxy-notice--warn :global(svg) {
    color: var(--oa-err);
  }

  .domains-content {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .pills-group {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    min-width: 0;
  }

  .pills-label {
    font-weight: 700;
    font-size: 11px;
    line-height: 100%;
    letter-spacing: 0.5px;
    text-transform: uppercase;
    color: var(--oa-muted);
  }

  .pill {
    min-height: 23px;
    border-radius: 6px;
    background: var(--gx-ring-soft);
    display: inline-flex;
    align-items: center;
    padding: 4px 10px;
    max-width: 100%;
  }

  .pill span {
    font-weight: 600;
    font-size: 12px;
    line-height: 100%;
    color: var(--oa-name);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* A chip in the draft carries its own remove control; the saved list is
     read-only, so only the editing card shows these. */
  .pill--draft {
    gap: 6px;
    padding-inline-end: 4px;
  }

  .pill__remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    border-radius: 4px;
    font-size: 13px;
    line-height: 1;
    color: var(--oa-body);
    flex-shrink: 0;
  }

  .pill__remove:hover:not(:disabled) {
    background: var(--gx-org-track);
    color: var(--oa-name);
  }

  .pill__remove:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 1px;
  }

  /* ".domain-editor" — the input and the two actions the expanded card adds. */
  .domain-editor {
    display: flex;
    flex-direction: column;
    gap: 20px;
    align-self: stretch;
    /* Keep the Cancel/Save row off the card's bottom edge. */
    padding-bottom: 8px;
  }

  .domain-editor__input {
    min-height: 50px;
    box-sizing: border-box;
    padding: 16px;
    border-radius: 8px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    font-weight: 400;
    font-size: 14px;
    color: var(--gx-slate-900);
    transition: box-shadow 120ms ease;
  }

  .domain-editor__input:focus {
    box-shadow:
      inset 0 0 0 1.5px var(--gx-tx-chip-icon-fg),
      inset 0 0 4px 0 rgba(59, 103, 189, 0.149);
  }

  .domain-editor__input::placeholder {
    color: var(--gx-slate-400);
    opacity: 1;
  }

  .pill--warn {
    background: var(--gx-mcpd-warn-bg);
  }

  .pill--warn span {
    color: var(--gx-mcpd-warn-fg);
  }

  .warning-label {
    display: flex;
    gap: 6px;
    align-items: center;
    color: var(--gx-org-warn);
  }

  .warning-label svg {
    display: block;
    flex-shrink: 0;
  }

  .warning-label span {
    font-weight: 600;
    font-size: 12px;
    line-height: 1.3;
  }

  /* ---------------- ".skel-card" (loading) ---------------- */
  .skel-card {
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    padding: 24px;
    align-self: stretch;
    min-height: 87px;
    display: flex;
    align-items: center;
  }

  .skel-row {
    display: flex;
    gap: 16px;
    align-items: center;
    width: 100%;
  }

  .skel {
    background: var(--oa-skel);
    border-radius: 6px;
    position: relative;
    overflow: hidden;
  }

  .skel::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(
      90deg,
      transparent,
      var(--oa-skel-sheen),
      transparent
    );
    animation: oa-shimmer 1.4s infinite;
  }

  @keyframes oa-shimmer {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(100%);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .skel::after {
      animation: none;
    }
  }

  .skel-icon {
    width: 39px;
    height: 39px;
    border-radius: 8px;
    flex-shrink: 0;
  }

  .skel-lines {
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex-grow: 1;
    max-width: 320px;
  }

  .skel-line {
    height: 12px;
    border-radius: 4px;
  }

  /* ---------------- ".empty-card" (empty / error) ---------------- */
  .empty-card {
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    flex-direction: column;
    gap: 24px;
    padding: 64px;
    justify-content: center;
    align-items: center;
    align-self: stretch;
  }

  .warning-icon-bg {
    width: 48px;
    height: 48px;
    border-radius: 12px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--oa-body);
  }

  .warning-icon-bg :global(svg) {
    display: block;
  }

  .empty-text-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: center;
    max-width: 400px;
  }

  .empty-title {
    font-weight: 700;
    font-size: 16px;
    text-align: center;
    line-height: 100%;
    color: var(--oa-name);
  }

  .empty-body {
    font-weight: 400;
    font-size: 13px;
    text-align: center;
    line-height: 1.5;
    color: var(--oa-body);
  }
  /* ---------------- dialogs ----------------
     authorisation.html ships no dialog of its own, so the Edit and Delete
     cards borrow the light 560px shell the rest of the redesign uses
     (Modal variant="access-control"). */
  .confirm-text {
    margin: 0;
    font-size: 14px;
    line-height: 1.6;
    color: var(--gx-slate-700);
  }

  .edit-loading {
    padding: 24px 0;
    display: flex;
    justify-content: center;
    align-self: stretch;
  }

  .edit-form {
    display: flex;
    flex-direction: column;
    gap: 20px;
    align-self: stretch;
    width: 100%;
  }

  .field-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
    align-self: stretch;
  }

  /* The redesign drops the small-caps field label for a 14px sentence-case one
     with the required marker beside it. */
  .field-label {
    font-family: var(--gx-font);
    font-weight: 700;
    font-size: 14px;
    line-height: 100%;
    color: var(--oa-name);
  }

  .field-label--required::after {
    content: " *";
    color: var(--oa-err);
  }

  /* ".field-hint" — the "where do I find this?" line under each input. It is
     replaced by ".field-error" the moment the field is in error. */
  .field-hint {
    font-weight: 400;
    font-size: 12px;
    line-height: 1.45;
    color: var(--oa-hint);
  }

  /* ---------------- ".switch-field" — AC10 ----------------
     Both switches keep their behaviour and take the dialog's new shape: an
     icon-and-title row, with the control and its state word beneath. */
  .switch-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: flex-start;
    align-self: stretch;
  }

  .switch-label-row {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--oa-name);
  }

  .switch-label-row svg {
    flex-shrink: 0;
  }

  .switch-title {
    font-weight: 700;
    font-size: 14px;
    line-height: 100%;
    color: var(--oa-name);
  }

  .status-switch--lg {
    gap: 10px;
  }

  .status-switch--lg .toggle {
    width: 44px;
    height: 24px;
    border-radius: 12px;
  }

  .status-switch--lg .toggle-thumb {
    width: 20px;
    height: 20px;
  }

  .switch-state {
    font-weight: 400;
    font-size: 14px;
    line-height: 100%;
    color: var(--oa-body);
  }

  .input-wrapper {
    position: relative;
    min-height: 42px;
    border-radius: 10px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    display: flex;
    padding-inline: 14px;
    align-items: center;
    align-self: stretch;
    box-sizing: border-box;
    transition: box-shadow 120ms ease;
  }

  .input-wrapper:focus-within {
    box-shadow:
      inset 0 0 0 1.5px var(--gx-tx-chip-icon-fg),
      inset 0 0 4px 0 rgba(59, 103, 189, 0.149);
  }

  .input-wrapper--error {
    background: var(--oa-err-bg);
    box-shadow: inset 0 0 0 1px var(--oa-err);
  }

  .input-wrapper--error:focus-within {
    box-shadow: inset 0 0 0 1.5px var(--oa-err);
  }

  .input-wrapper input {
    flex-grow: 1;
    min-width: 0;
    padding-block: 12px;
    font-weight: 400;
    font-size: 14px;
    color: var(--gx-slate-900);
  }

  .input-wrapper input::placeholder {
    color: var(--gx-slate-400);
    opacity: 1;
  }

  .secret-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: 6px;
    flex-shrink: 0;
    color: var(--gx-slate-500);
    transition: color 120ms ease;
  }

  .secret-toggle:hover {
    color: var(--gx-slate-900);
  }

  .secret-toggle:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  .secret-toggle svg {
    display: block;
  }

  .field-error {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 500;
    font-size: 13px;
    line-height: 1.4;
    color: var(--oa-err);
  }

  .field-error svg {
    flex-shrink: 0;
  }

  /* ---------------- AC7 — ".docs-link" ---------------- */
  .docs-link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    font-size: 14px;
    line-height: 100%;
    color: var(--oa-link);
    text-decoration: none;
  }

  .docs-link:hover {
    text-decoration: underline;
  }

  .docs-link svg {
    flex-shrink: 0;
  }

  /* ---------------- AC6 — ".scopes" ----------------
     The scope list is fixed by the API, so it is disclosed rather than edited. */
  .scopes {
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-self: stretch;
  }

  .scopes__trigger {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    align-self: flex-start;
    font-weight: 600;
    font-size: 14px;
    line-height: 100%;
    color: var(--oa-link);
  }

  .scopes__trigger:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 3px;
    border-radius: 4px;
  }

  .scopes__chevron {
    display: inline-flex;
    transition: transform 160ms ease;
  }

  .scopes__chevron--open {
    transform: rotate(180deg);
  }

  .scopes-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
    border-radius: 8px;
    background: var(--oa-inert-bg);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
  }

  .scope-item {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .scope-check {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--oa-ok);
  }

  .scope-name {
    font-weight: 500;
    font-size: 14px;
    line-height: 100%;
    color: var(--oa-name);
  }

  .scopes-note {
    font-style: italic;
    font-size: 12px;
    line-height: 1.45;
    color: var(--oa-body);
  }

  /* ---------------- AC8 — the saved state ---------------- */
  .success-banner {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 16px;
    border-radius: 8px;
    background: var(--oa-ok-bg);
    box-shadow: inset 0 0 0 1px var(--oa-ok-ring);
    align-self: stretch;
  }

  .success-title {
    font-weight: 700;
    font-size: 14px;
    line-height: 100%;
    color: var(--oa-ok);
  }

  .success-body {
    font-weight: 400;
    font-size: 13px;
    line-height: 1.45;
    color: var(--oa-body);
  }

  /* The credentials stay visible after the save, but inert. */
  .readonly-field {
    min-height: 42px;
    display: flex;
    align-items: center;
    align-self: stretch;
    padding: 12px;
    border-radius: 10px;
    background: var(--oa-inert-bg);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    font-size: 14px;
    color: var(--oa-body);
    overflow-wrap: anywhere;
  }

  .info-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    position: relative;
    cursor: help;
    color: var(--gx-slate-400);
    transition: color 120ms ease;
  }

  .info-icon-btn:hover {
    color: var(--gx-slate-600);
  }

  .info-tooltip {
    display: none;
    position: absolute;
    bottom: calc(100% + 8px);
    inset-inline-start: 50%;
    transform: translateX(-50%);
    background: var(--gx-slate-900);
    color: var(--gx-card);
    font-size: 11px;
    font-weight: 400;
    line-height: 1.4;
    letter-spacing: normal;
    text-transform: none;
    padding: 6px 10px;
    border-radius: 6px;
    width: max-content;
    max-width: 240px;
    white-space: normal;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
    z-index: 10;
    pointer-events: none;
  }

  .info-icon-btn:hover .info-tooltip,
  .info-icon-btn:focus-visible .info-tooltip {
    display: block;
  }

  .footer-actions {
    display: flex;
    gap: 12px;
    flex-shrink: 0;
    margin-inline-start: auto;
  }

  .btn-cancel,
  .btn-primary,
  .btn-danger,
  .btn-draft {
    height: 37px;
    border-radius: 10px;
    padding: 10px 16px;
    font-family: var(--gx-font);
    font-weight: 600;
    font-size: 14px;
    line-height: 100%;
    transition: background-color 120ms ease;
  }

  /* doc 01 — "Save as draft" is a quieter sibling of the primary button. */
  .btn-draft {
    background: var(--oa-via-bg);
    color: var(--oa-via-fg);
    box-shadow: inset 0 0 0 1px var(--oa-icon-ring);
  }

  .btn-draft:hover:not(:disabled) {
    background: var(--gx-org-track);
  }

  .btn-draft:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  /* doc 01 — redirect-URL copy row (setup step 2). */
  .copy-field {
    display: flex;
    align-items: stretch;
    gap: 8px;
  }

  .copy-field__url {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    padding: 0 12px;
    height: 38px;
    border-radius: 9px;
    background: var(--oa-inert-bg);
    box-shadow: inset 0 0 0 1px var(--oa-icon-ring);
    font-family: var(--gx-font-mono, ui-monospace, "SF Mono", Menlo, monospace);
    font-size: 13px;
    color: var(--oa-name);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .copy-field__btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 13px;
    height: 38px;
    flex-shrink: 0;
    border-radius: 9px;
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--oa-icon-ring);
    font-size: 13px;
    font-weight: 600;
    color: var(--oa-link);
  }

  .copy-field__btn:hover {
    background: var(--oa-inert-bg);
  }

  /* doc 01 — Advanced options panel rows. */
  .adv-card {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .adv-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  .adv-row__text {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .adv-row__title {
    font-size: 14px;
    font-weight: 600;
    color: var(--oa-name);
  }

  .adv-row__desc {
    font-size: 12.5px;
    color: var(--oa-body);
  }

  .adv-field {
    gap: 6px;
  }

  .adv-field .input-wrapper {
    max-width: 220px;
  }

  .adv-scopes {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 2px;
    border-top: 1px solid var(--oa-icon-ring);
  }

  .adv-scopes__list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .btn-cancel {
    background: var(--gx-card);
    box-shadow: inset 0 0 0 1px var(--gx-hair);
    color: var(--gx-ac-slate-600);
  }

  .btn-cancel:hover:not(:disabled) {
    background: var(--gx-org-track);
  }

  .btn-primary {
    background: var(--gx-tx-chip-icon-fg);
    color: #fff;
  }

  .btn-primary:hover:not(:disabled) {
    background: var(--gx-ac-cta-hover);
  }

  .btn-danger {
    background: var(--gx-org-danger);
    color: #fff;
  }

  .btn-danger:hover:not(:disabled) {
    background: var(--gx-org-danger-hover);
  }

  .btn-cancel:focus-visible,
  .btn-primary:focus-visible,
  .btn-danger:focus-visible {
    outline: 2px solid var(--gx-org-primary-500);
    outline-offset: 2px;
  }

  @media (max-width: 768px) {
    .authorisation-container {
      padding: 20px;
      gap: 20px;
    }

    .provider-card,
    .skel-card {
      padding: 16px;
    }

    .empty-card {
      padding: 40px 24px;
    }
  }

  /* ===== Control Hub redesign (doc 01): the Browse button, the Via Grengin /
     Direct sections, the three-state status chip, and the health strip. ===== */

  .browse-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 38px;
    padding: 0 16px;
    border-radius: 8px;
    background: var(--oa-primary);
    color: #fff;
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
  }

  .browse-btn:hover {
    background: var(--oa-primary-hover);
  }

  .auth-sections {
    display: flex;
    flex-direction: column;
    gap: 30px;
  }

  .auth-section__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  .auth-section__title {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    font-size: 19px;
    font-weight: 600;
    color: var(--oa-name);
  }

  .auth-section__tile {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .auth-section__tile--via {
    background: var(--oa-via-bg);
    color: var(--oa-via-fg);
  }

  .auth-section__tile--direct {
    background: var(--oa-direct-bg);
    color: var(--oa-direct-fg);
  }

  .auth-section__meta {
    font-size: 13px;
    color: var(--oa-body);
  }

  .auth-section__desc {
    margin: 12px 0 10px;
    font-size: 14px;
    color: var(--oa-body);
  }

  /* ===== Provider card (.pcard), transcribed from the prototype. ===== */
  .pcard {
    background: var(--gx-card, #fff);
    border: 1px solid var(--oa-icon-ring);
    border-radius: 14px;
    padding: 0 24px;
  }

  .pcard--dashed {
    border-style: dashed;
    background: var(--oa-inert-bg);
  }

  .pcard--attention {
    border-color: var(--oa-err);
  }

  .pcard-top {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 24px 0 16px;
  }

  .pcard--dashed .pcard-top {
    padding-bottom: 20px;
  }

  .logo {
    width: 48px;
    height: 48px;
    border-radius: 10px;
    background: var(--gx-card, #fff);
    border: 1px solid var(--oa-icon-ring);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  /* The brand mark fills the tile; drop its own tile chrome. */
  .logo .logo-square {
    width: 30px;
    height: 30px;
  }

  .logo .logo-square--art {
    padding: 0;
    background: transparent;
    box-shadow: none;
  }

  .logo .logo-square--tile {
    border-radius: 7px;
  }

  .logo .logo-square--initial {
    width: 48px;
    height: 48px;
    border-radius: 10px;
    background: transparent;
    font-size: 18px;
  }

  .pinfo {
    flex: 1;
    min-width: 0;
  }

  .pname-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
  }

  .pname {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
    color: var(--oa-name);
  }

  .pdesc {
    margin: 3px 0 0;
    font-size: 14px;
    color: var(--oa-body);
  }

  /* Three-state status chip. */
  .status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
  }

  .status__dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: currentColor;
    flex-shrink: 0;
  }

  .status--active {
    color: var(--oa-via-fg);
  }

  .status--disabled {
    color: var(--oa-body);
  }

  .status--disabled .status__dot {
    background: var(--oa-muted);
  }

  .status--notset,
  .status--draft {
    color: var(--oa-chip-fg);
  }

  .status--notset .status__dot,
  .status--draft .status__dot {
    background: transparent;
    border: 1.6px solid var(--oa-chip-fg);
  }

  /* "Ready to enable" — set up but off, waiting on a test + enable (doc 01). */
  .status--ready {
    color: var(--oa-warn-fg);
  }

  .status--ready .status__dot {
    background: var(--oa-warn-fg);
  }

  /* The fields a draft still needs, listed beside its badge (doc 01). */
  .status-missing {
    font-size: 12px;
    font-weight: 500;
    color: var(--oa-muted);
  }

  /* "Test connection" block in the Configure dialog (doc 01). */
  .test-conn {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
  }

  .btn-test {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 14px;
    border-radius: 8px;
    background: var(--oa-card, transparent);
    box-shadow: inset 0 0 0 1px var(--oa-icon-ring);
    color: var(--oa-name);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition:
      box-shadow 120ms ease,
      background 120ms ease;
  }

  .btn-test:hover:not(:disabled) {
    background: var(--oa-inert-bg);
  }

  .btn-test:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .test-result {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 8px 10px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 500;
    width: 100%;
    box-sizing: border-box;
  }

  .test-result svg {
    flex-shrink: 0;
  }

  .test-result--ok {
    background: var(--oa-ok-bg);
    color: var(--oa-via-fg);
  }

  .test-result--fail {
    background: var(--oa-err-bg);
    color: var(--oa-err);
  }

  /* A locked switch (PKCE): shown on, but not operable (doc 01). */
  .status-switch--locked {
    opacity: 0.7;
    cursor: not-allowed;
  }

  .status-switch--locked input {
    cursor: not-allowed;
  }

  /* "Managed by Grengin" / "Your app" marker chips. */
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 11px;
    border-radius: 999px;
    background: var(--oa-direct-bg);
    border: 1px solid var(--oa-icon-ring);
    color: var(--oa-direct-fg);
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
  }

  .chip--app {
    height: 22px;
    border-radius: 5px;
  }

  /* Card actions: two icon squares + the enable switch. */
  .pactions {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-left: auto;
  }

  .icon-sq {
    width: 40px;
    height: 40px;
    border-radius: 8px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--oa-inert-bg);
    border: 1px solid var(--oa-icon-ring);
    color: var(--oa-icon-fg);
  }

  .icon-sq:hover:not(:disabled) {
    background: var(--gx-fill-soft, rgb(233, 238, 247));
  }

  .icon-sq--danger {
    background: var(--oa-del-bg);
    border-color: var(--oa-del-fg);
    color: var(--oa-del-fg);
  }

  .btn-soft {
    margin-left: auto;
    height: 40px;
    padding: 0 18px;
    border-radius: 8px;
    background: var(--oa-direct-bg);
    color: var(--oa-direct-fg);
    font-size: 14px;
    font-weight: 600;
  }

  .btn-soft:hover:not(:disabled) {
    filter: brightness(0.97);
  }

  .sw {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-width: 104px;
    font-size: 14px;
    font-weight: 600;
    color: var(--oa-name);
    cursor: pointer;
    position: relative;
  }

  .sw input {
    position: absolute;
    opacity: 0;
    width: 0;
    height: 0;
  }

  .sw__track {
    position: relative;
    width: 42px;
    height: 24px;
    border-radius: 12px;
    background: var(--oa-toggle-off);
    transition: background 0.15s;
    flex-shrink: 0;
  }

  .sw__track::after {
    content: "";
    position: absolute;
    top: 3px;
    inset-inline-start: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 2px rgba(15, 30, 63, 0.25);
    transition: transform 0.15s;
  }

  .sw input:checked + .sw__track,
  .sw--readonly[data-on="true"] .sw__track {
    background: var(--oa-toggle-on);
  }

  .sw input:checked + .sw__track::after,
  .sw--readonly[data-on="true"] .sw__track::after {
    transform: translateX(18px);
  }

  .sw:has(input:disabled) {
    opacity: 0.7;
    cursor: not-allowed;
  }

  /* Allowed-domains row. */
  .pdomains {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    border-top: 1px solid var(--oa-icon-ring);
    padding: 16px 0;
  }

  .label-caps {
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.8px;
    text-transform: uppercase;
    color: var(--oa-body);
  }

  .dchip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 12px;
    border-radius: 7px;
    background: var(--oa-inert-bg);
    border: 1px solid var(--oa-icon-ring);
    font-size: 14px;
    font-weight: 600;
    color: var(--oa-name);
  }

  .dchip--all {
    background: var(--oa-warn-bg);
    border-color: var(--oa-warn-ring);
    color: var(--oa-warn-fg);
  }

  .dchip--draft {
    padding-inline-end: 6px;
  }

  .dchip__remove {
    color: var(--oa-body);
    font-size: 16px;
    line-height: 1;
  }

  .link {
    font-size: 14px;
    font-weight: 600;
    color: var(--oa-link);
    background: none;
  }

  .link:hover:not(:disabled) {
    text-decoration: underline;
  }

  .warn-inline {
    margin-inline-start: auto;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    color: var(--oa-warn-fg);
  }

  /* Health strip (doc 01). */
  .provider-card--attention {
    border-color: var(--oa-err);
  }

  .attention-strip {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 0 18px;
    padding: 10px 14px;
    border-radius: 8px;
    font-size: 14px;
    line-height: 20px;
    font-weight: 500;
  }

  .attention-strip--warning {
    background: var(--oa-warn-bg);
    border: 1px solid var(--oa-warn-ring);
    color: var(--oa-warn-fg);
  }

  .attention-strip--error {
    background: var(--oa-err-bg);
    border: 1px solid var(--oa-del-fg);
    color: var(--oa-del-fg);
  }

  .attention-strip :global(svg) {
    flex-shrink: 0;
  }

  /* ===== Browse providers modal (doc 01), transcribed from the prototype. ===== */
  .bp-overlay {
    position: fixed;
    inset: 0;
    /* Above the fixed app sidebar (z-index 1000, 1001 on mobile) and the
       #modal-portal layer, so the scrim covers the whole shell, not just the
       content pane. */
    z-index: 1100;
    background: rgba(14, 24, 40, 0.55);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    overflow-y: auto;
    padding: 36px 20px;
  }

  .bp-modal {
    position: relative;
    width: 880px;
    max-width: 100%;
    background: var(--gx-card, #fff);
    border-radius: 16px;
    overflow: hidden;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
  }

  .bp-modal__rule {
    height: 4px;
    background: linear-gradient(90deg, var(--oa-primary), var(--oa-via-fg));
  }

  .bp-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: 26px 30px 22px;
    border-bottom: 1px solid var(--oa-icon-ring);
  }

  .bp-head h1 {
    margin: 0;
    font-size: 22px;
    font-weight: 700;
    color: var(--oa-name);
  }

  .bp-head p {
    margin: 8px 0 0;
    font-size: 14px;
    color: var(--oa-body);
  }

  .bp-close {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    border: 1px solid var(--oa-icon-ring);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--gx-card, #fff);
    color: var(--oa-icon-fg);
    flex-shrink: 0;
  }

  .bp-close:hover {
    background: var(--oa-inert-bg);
  }

  .bp-body {
    padding: 22px 30px 28px;
  }

  .bp-tools {
    display: flex;
    gap: 12px;
    margin-bottom: 22px;
  }

  .bp-search {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 45px;
    padding: 0 15px;
    background: var(--oa-inert-bg);
    border: 1px solid var(--oa-icon-ring);
    border-radius: 10px;
    color: var(--oa-icon-fg);
  }

  .bp-search:focus-within {
    border-color: var(--oa-primary);
  }

  .bp-search input {
    flex: 1;
    min-width: 0;
    width: auto;
    border: 0;
    outline: none;
    background: transparent;
    font: inherit;
    font-size: 15px;
    color: var(--oa-name);
    padding: 0;
    box-shadow: none;
  }

  .seg {
    display: flex;
    gap: 2px;
    padding: 4px;
    background: var(--oa-inert-bg);
    border: 1px solid var(--oa-icon-ring);
    border-radius: 10px;
  }

  .seg button {
    height: 35px;
    padding: 0 15px;
    border-radius: 7px;
    font-size: 14px;
    font-weight: 500;
    color: var(--oa-body);
  }

  .seg button[aria-pressed="true"] {
    background: var(--oa-direct-bg);
    color: var(--oa-direct-fg);
    font-weight: 600;
  }

  .bp-count {
    font-size: 13px;
    color: var(--oa-body);
    margin: -8px 0 18px;
  }

  .bp-group {
    margin-bottom: 22px;
  }

  .bp-group-head {
    display: flex;
    align-items: baseline;
    gap: 12px;
    margin-bottom: 14px;
    flex-wrap: wrap;
  }

  .bp-group-head h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    color: var(--oa-name);
  }

  .bp-group-head p {
    margin: 0;
    font-size: 14px;
    color: var(--oa-body);
  }

  .bp-grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
  }

  .bp-grid3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 14px;
  }

  .bp-grid3--searching {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .vg-card {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 78px;
    padding: 12px 16px;
    background: var(--oa-inert-bg);
    border: 1px solid var(--oa-icon-ring);
    border-radius: 12px;
  }

  .vg-card .logo,
  .d-card .logo {
    width: 44px;
    height: 44px;
  }

  .bp-card-text {
    flex: 1;
    min-width: 0;
  }

  .vg-card .nm,
  .d-card .nm {
    font-size: 15px;
    font-weight: 700;
    color: var(--oa-name);
  }

  .vg-card .ds,
  .d-card .ds {
    font-size: 13px;
    color: var(--oa-body);
    margin: 2px 0 0;
  }

  .d-card {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 16px;
    min-height: 142px;
    background: var(--oa-inert-bg);
    border: 1px solid var(--oa-icon-ring);
    border-radius: 12px;
  }

  .d-card__row {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .d-card--added {
    border-color: var(--oa-via-fg);
  }

  .d-card--soon {
    background: var(--gx-card, #fff);
    border-style: dashed;
  }

  .bp-grid3--searching .d-card {
    flex-direction: row;
    align-items: center;
    min-height: 78px;
  }

  .bp-grid3--searching .d-card .ds {
    display: none;
  }

  .bp-grid3--searching .d-card__row {
    flex: 1;
  }

  .act {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
    align-self: flex-start;
  }

  .act--add {
    color: var(--oa-link);
    background: none;
  }

  .act--add:hover:not(:disabled) {
    text-decoration: underline;
  }

  .act--added {
    color: var(--oa-via-fg);
  }

  .soon-chip {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    height: 23px;
    padding: 0 10px;
    border-radius: 5px;
    background: var(--oa-inert-bg);
    border: 1px solid var(--oa-icon-ring);
    font-size: 12px;
    font-weight: 600;
    color: var(--oa-body);
  }

  .bp-empty {
    font-size: 14px;
    color: var(--oa-body);
    padding: 8px 0 4px;
  }

  .bp-foot {
    margin: 6px 0 0;
    font-size: 13px;
    color: var(--oa-body);
  }

  @media (max-width: 720px) {
    .bp-tools {
      flex-wrap: wrap;
    }

    .bp-grid2,
    .bp-grid3,
    .bp-grid3--searching {
      grid-template-columns: 1fr;
    }
  }

  /* ===== Empty state (doc 01) ===== */
  .auth-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 64px 24px 56px;
    background: var(--gx-card, #fff);
    border: 1px dashed var(--oa-icon-ring);
    border-radius: 16px;
  }

  .auth-empty__tile {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 56px;
    height: 56px;
    border-radius: 14px;
    margin-bottom: 16px;
    background: var(--oa-direct-bg);
    color: var(--oa-primary);
  }

  .auth-empty h2 {
    margin: 0 0 12px;
    font-size: 21px;
    font-weight: 700;
    color: var(--oa-name);
  }

  .auth-empty p {
    margin: 0 0 20px;
    max-width: 480px;
    font-size: 14px;
    line-height: 21px;
    color: var(--oa-body);
  }

  .auth-empty__cta {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 40px;
    padding: 0 18px;
    border-radius: 10px;
    background: var(--oa-primary);
    color: #fff;
    font-size: 14px;
    font-weight: 600;
  }

  .auth-empty__cta:hover {
    background: var(--oa-primary-hover);
  }

  /* ===== Lockout / switch dialogs (doc 01 / doc 08) ===== */
  .auth-dialog-overlay {
    position: fixed;
    inset: 0;
    /* Above the fixed app sidebar (z-index 1000, 1001 on mobile) and the Browse
       scrim, so a lockout/switch dialog raised from the Browse modal stacks on
       top of it. */
    z-index: 1200;
    background: rgba(14, 24, 40, 0.55);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    overflow-y: auto;
    padding: 80px 20px 40px;
  }

  .auth-dialog {
    width: 520px;
    max-width: 100%;
    background: var(--gx-card, #fff);
    border: 1px solid var(--oa-icon-ring);
    border-radius: 18px;
    padding: 26px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.25);
  }

  .auth-dialog__tile {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    border-radius: 10px;
    margin-bottom: 18px;
  }

  .auth-dialog__tile--red {
    background: var(--oa-err-bg);
    color: var(--oa-del-fg);
  }

  .auth-dialog__tile--amber {
    background: var(--oa-warn-bg);
    color: var(--oa-warn-fg);
  }

  .auth-dialog h1 {
    margin: 0 0 8px;
    font-size: 22px;
    font-weight: 700;
    color: var(--oa-name);
  }

  .auth-dialog > p {
    margin: 0 0 18px;
    font-size: 15px;
    line-height: 21px;
    color: var(--oa-body);
  }

  .auth-dialog__box {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    padding: 12px 16px 13px;
    border-radius: 10px;
    font-size: 14.5px;
    line-height: 21px;
    margin-bottom: 22px;
  }

  .auth-dialog__box :global(svg) {
    margin-top: 3px;
    flex-shrink: 0;
  }

  .auth-dialog__box--info {
    background: var(--oa-inert-bg);
    color: var(--oa-name);
  }

  .auth-dialog__box--danger {
    background: var(--oa-err-bg);
    border: 1px solid var(--oa-del-fg);
    color: var(--oa-del-fg);
  }

  .auth-dialog__actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }

  .auth-dialog__ghost,
  .auth-dialog__solid {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 42px;
    padding: 0 18px;
    border-radius: 10px;
    font-size: 15px;
    font-weight: 600;
  }

  .auth-dialog__ghost {
    background: var(--gx-card, #fff);
    box-shadow: inset 0 0 0 1px var(--oa-icon-ring);
    color: var(--oa-name);
  }

  .auth-dialog__ghost:hover {
    background: var(--oa-inert-bg);
  }

  .auth-dialog__solid {
    background: var(--oa-primary);
    color: #fff;
  }

  .auth-dialog__solid:hover {
    background: var(--oa-primary-hover);
  }
</style>
