/**
 * Filler Cloud's counting as `fetch` sees it (FillerCloud `src/usage.rs`): ids are per account and count once, a hold ends
 * after an hour, what was sent always counts, past what is left as `beyond`. Also used by FillerAgent's tests.
 */
export class FakeCloud {
  readonly url = "https://cloud.test";
  /** `user/id` of everything counted. */
  counted: string[] = [];
  /** `user/id` → the `sent_at` it was counted with. */
  sentAt = new Map<string, string | undefined>();
  holds = new Map<string, { status: "held" | "released" | "committed"; expires: number }>();
  limit = Infinity;
  /** Bought ones left, for everybody. */
  bought = 0;
  /** Accounts on their own key and Drive. */
  own = new Set<string>();
  /** `user/id` of what took nothing from the allowance: sent past it, or on one's own key. */
  beyond = new Set<string>();
  unlimited = new Set<string>();
  /** token → account */
  tokens = new Map<string, string>();
  calls: string[] = [];
  /** Answers in the server's place; undefined = the server's own. */
  before: (call: string, body: { id?: string } | null) => Response | Promise<Response> | undefined = () => undefined;
  /** The server does its work, and then its answer is lost. */
  loseAnswer = false;

  signIn(userId: string) {
    const token = `flr_${userId}_${this.tokens.size}`;
    this.tokens.set(token, userId);
    return { url: this.url, token, userId, email: `${userId}@example.test` };
  }

  of(userId: string): string[] {
    return this.counted.filter((k) => k.startsWith(`${userId}/`)).map((k) => k.slice(userId.length + 1));
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    if (url.origin !== this.url) throw new TypeError(`unexpected request to ${url.origin}`);
    const call = `${init.method ?? "GET"} ${url.pathname}`;
    this.calls.push(call);
    const body = init.body ? (JSON.parse(String(init.body)) as { id: string }) : null;
    const instead = await this.before(call, body);
    if (instead) return instead;
    const answer = this.answer(call, new Headers(init.headers), body as (typeof body & { sent_at?: string; plan?: string }) | null);
    if (this.loseAnswer) throw new TypeError("connection reset");
    return answer;
  };

  static no(status: number, code: string, headers: Record<string, string> = {}): Response {
    return Response.json({ error: `${code}.`, code }, { status, headers });
  }

  private open(user: string): number {
    return [...this.holds].filter(([k, h]) => k.startsWith(`${user}/`) && h.status === "held" && h.expires > Date.now()).length;
  }

  private answer(call: string, headers: Headers, body: { id: string; sent_at?: string; plan?: string } | null): Response {
    const user = this.tokens.get(headers.get("Authorization")?.replace("Bearer ", "") ?? "");
    if (!user) return FakeCloud.no(401, "unauthorized");
    if (headers.get("X-Filler-User") !== user) return FakeCloud.no(421, "other_account");
    const left = () => Math.max(0, this.limit + this.bought - this.counted.filter((k) => k.startsWith(`${user}/`) && !this.beyond.has(k) && !this.unlimited.has(k)).length - this.open(user));
    const count = (id: string, hasPlace: boolean) => {
      const key = `${user}/${id}`;
      const repeated = this.counted.includes(key);
      if (!repeated) {
        if (this.own.has(user)) this.unlimited.add(key);
        else if (!hasPlace && left() === 0) this.beyond.add(key);
        this.counted.push(key);
        this.sentAt.set(key, body?.sent_at);
      }
      return { repeated, beyond: this.beyond.has(key) ? 1 : 0 };
    };
    const entitlements = () => {
      const byo = this.own.has(user);
      const remaining = byo || !Number.isFinite(this.limit) ? null : left();
      return Response.json({ plan: byo ? "own" : "free", byo, meters: { applications: { remaining, extra: this.bought } } });
    };
    const known = call.endsWith("/commit") ? ["sent_at"] : call === "PUT /v1/plan" ? ["plan"] : ["id", "meter", "quantity", ...(call.endsWith("/events") ? ["sent_at"] : [])];
    if (body && Object.keys(body).some((k) => !known.includes(k))) return new Response("unknown field", { status: 422 });
    if (body?.sent_at !== undefined && Number.isNaN(Date.parse(body.sent_at))) return FakeCloud.no(400, "bad_request");
    if (call === "GET /v1/entitlements") return entitlements();
    if (call === "PUT /v1/plan") {
      if (body?.plan !== "own" && body?.plan !== "free") return FakeCloud.no(400, "bad_request");
      this.own[body.plan === "own" ? "add" : "delete"](user);
      return entitlements();
    }
    if (call === "POST /v1/auth/logout") return new Response(null, { status: 204 });
    if (call === "POST /v1/usage/events") {
      const counted = count(body!.id, false);
      return Response.json({ id: body!.id, status: "counted", ...counted }, { status: counted.repeated ? 200 : 201 });
    }
    if (call === "POST /v1/usage/holds") {
      const hold = this.holds.get(`${user}/${body!.id}`);
      if (hold) return hold.status === "committed" || (hold.status === "held" && hold.expires > Date.now()) ? Response.json({ id: body!.id, status: hold.status }) : FakeCloud.no(409, "conflict");
      if (!this.own.has(user) && left() === 0) return FakeCloud.no(402, "limit_reached");
      this.holds.set(`${user}/${body!.id}`, { status: "held", expires: Date.now() + 60 * 60_000 });
      return Response.json({ id: body!.id, status: "held" }, { status: 201 });
    }
    const m = /^(DELETE|POST) \/v1\/usage\/holds\/([^/]+)(\/commit)?$/.exec(call);
    const hold = m ? this.holds.get(`${user}/${m[2]}`) : undefined;
    if (!m || !hold) return FakeCloud.no(404, "not_found");
    if (m[3]) {
      if (hold.status === "released") return FakeCloud.no(409, "conflict");
      const hasPlace = hold.status === "held" && hold.expires > Date.now();
      hold.status = "committed";
      return Response.json({ id: m[2], status: "committed", ...count(m[2], hasPlace) });
    }
    if (hold.status === "committed") return FakeCloud.no(409, "conflict");
    hold.status = "released";
    return new Response(null, { status: 204 });
  }
}
