/** Why a request to an AI connection failed. */
export class AgentExecError extends Error {
  readonly code:
    | "timeout"
    | "network"
    | "http"
    | "empty"
    | "bad-response"
    | "auth"
    | "config"
    | "permission"
    | "unsupported";
  readonly status?: number;

  constructor(
    code: AgentExecError["code"],
    message: string,
    status?: number,
  ) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
