// A Worker that calls notify by its bindings, for tests/notify/worker.test.ts: as an app's
// (`PAGE`: the way in `Page`, the app `playground`), as the edge's (`NOTIFY`: `Notify`, the app
// `shipify`), and with no way in named (`PLAIN`). Each request names a binding, a call and its
// arguments; back comes what notify said, or the error it threw.
type Calls = Record<string, (...args: unknown[]) => Promise<unknown>> & {
  fetch: (url: string) => Promise<Response>;
};

export default {
  async fetch(req: Request, env: Record<string, Calls>): Promise<Response> {
    const { via, call, args } = (await req.json()) as {
      via: string;
      call: string;
      args: unknown[];
    };
    const to = env[via];
    try {
      if (call === "fetch")
        return Response.json({ status: (await to?.fetch("https://x/"))?.status });
      return Response.json({ said: await to?.[call]?.(...args) });
    } catch (e) {
      return Response.json({ threw: String((e as Error)?.message ?? e) });
    }
  },
};
