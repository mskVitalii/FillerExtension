/**
 * Filler Cloud's counting as `fetch` sees it (FillerCloud `src/usage.rs`): ids are per account and count once, a hold ends
 * after an hour, a commit counts even past the limit, an event doesn't. Also used by FillerAgent's tests.
 */
export class FakeCloud {
  readonly url = "https://cloud.test";
  /** `user/id` of everything counted. */
  counted: string[] = [];
  /** `user/id` → the `sent_at` it was counted with. */
  sentAt = new Map<string, string | undefined>();
  holds = new Map<string, { status: "held" | "released" | "committed"; expires: number }>();
  limit = Infinity;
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
    const answer = this.answer(call, new Headers(init.headers), body as (typeof body & { sent_at?: string }) | null);
    if (this.loseAnswer) throw new TypeError("connection reset");
    return answer;
  };

  static no(status: number, code: string, headers: Record<string, string> = {}): Response {
    return Response.json({ error: `${code}.`, code }, { status, headers });
  }

  private open(user: string): number {
    return [...this.holds].filter(([k, h]) => k.startsWith(`${user}/`) && h.status === "held" && h.expires > Date.now()).length;
  }

  private answer(call: string, headers: Headers, body: { id: string; sent_at?: string } | null): Response {
    const user = this.tokens.get(headers.get("Authorization")?.replace("Bearer ", "") ?? "");
    if (!user) return FakeCloud.no(401, "unauthorized");
    if (headers.get("X-Filler-User") !== user) return FakeCloud.no(421, "other_account");
    const room = () => this.of(user).length + this.open(user) < this.limit;
    const count = (id: string) => {
      const repeated = this.counted.includes(`${user}/${id}`);
      if (!repeated) {
        this.counted.push(`${user}/${id}`);
        this.sentAt.set(`${user}/${id}`, body?.sent_at);
      }
      return repeated;
    };
    const known = call.endsWith("/commit") ? ["sent_at"] : ["id", "meter", "quantity", ...(call.endsWith("/events") ? ["sent_at"] : [])];
    if (body && Object.keys(body).some((k) => !known.includes(k))) return new Response("unknown field", { status: 422 });
    if (body?.sent_at !== undefined && Number.isNaN(Date.parse(body.sent_at))) return FakeCloud.no(400, "bad_request");
    if (call === "GET /v1/entitlements") {
      const remaining = Number.isFinite(this.limit) ? Math.max(0, this.limit - this.of(user).length - this.open(user)) : null;
      return Response.json({ meters: { applications: { remaining } } });
    }
    if (call === "POST /v1/auth/logout") return new Response(null, { status: 204 });
    if (call === "POST /v1/usage/events") {
      const known = this.counted.includes(`${user}/${body!.id}`);
      if (!known && !room()) return FakeCloud.no(402, "limit_reached");
      return Response.json({ id: body!.id, status: "counted", repeated: count(body!.id) }, { status: known ? 200 : 201 });
    }
    if (call === "POST /v1/usage/holds") {
      const hold = this.holds.get(`${user}/${body!.id}`);
      if (hold) return hold.status === "committed" || (hold.status === "held" && hold.expires > Date.now()) ? Response.json({ id: body!.id, status: hold.status }) : FakeCloud.no(409, "conflict");
      if (!room()) return FakeCloud.no(402, "limit_reached");
      this.holds.set(`${user}/${body!.id}`, { status: "held", expires: Date.now() + 60 * 60_000 });
      return Response.json({ id: body!.id, status: "held" }, { status: 201 });
    }
    const m = /^(DELETE|POST) \/v1\/usage\/holds\/([^/]+)(\/commit)?$/.exec(call);
    const hold = m ? this.holds.get(`${user}/${m[2]}`) : undefined;
    if (!m || !hold) return FakeCloud.no(404, "not_found");
    if (m[3]) {
      if (hold.status === "released") return FakeCloud.no(409, "conflict");
      hold.status = "committed";
      return Response.json({ id: m[2], status: "committed", repeated: count(m[2]) });
    }
    if (hold.status === "committed") return FakeCloud.no(409, "conflict");
    hold.status = "released";
    return new Response(null, { status: 204 });
  }
}
