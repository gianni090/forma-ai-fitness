export class RequestError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}
export async function request<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  let data;
  try {
    response = await fetch(path, {
      method, signal, cache: "no-store",
      ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    data = await response.json().catch(() => null);
  } catch {
    if (signal?.aborted) throw new RequestError("Сервер долго не отвечает. Попробуйте снова.", 0, "read_timeout");
    throw new RequestError("Нет связи с сервером. Проверьте соединение и повторите.", 0, "network");
  }
  if (signal?.aborted) throw new RequestError("Сервер долго не отвечает. Попробуйте снова.", 0, "read_timeout");
  if (!response.ok) throw new RequestError(data?.error || "Не удалось выполнить действие.", response.status, data?.code);
  if (!data) throw new RequestError("Сервер вернул пустой ответ.", 502);
  return data as T;
}
