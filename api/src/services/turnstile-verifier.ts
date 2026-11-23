export interface ITurnstileVerifier {
  verify(token: string, remoteIp?: string): Promise<{ success: boolean; error?: string }>;
}

export class TurnstileVerifier implements ITurnstileVerifier {
  private secretKey?: string;
  private fetchFn: typeof fetch;

  constructor(secretKey?: string, fetchFn: typeof fetch = fetch) {
    this.secretKey = secretKey;
    const rawFetch = fetchFn || fetch;
    this.fetchFn = (...args: Parameters<typeof fetch>) => rawFetch(...args);
  }

  async verify(token: string, remoteIp?: string): Promise<{ success: boolean; error?: string }> {
    // Only allow dev bypass when no Turnstile secret key is configured
    if (!this.secretKey) {
      return { success: true };
    }

    if (!token || token === 'dummy-dev-token') {
      return {
        success: false,
        error: 'Turnstile verification failed: missing or invalid token',
      };
    }

    try {
      const form = new URLSearchParams();
      form.append('secret', this.secretKey);
      form.append('response', token);
      if (remoteIp) {
        form.append('remoteip', remoteIp);
      }

      const res = await this.fetchFn('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });

      if (!res.ok) {
        return {
          success: false,
          error: `Turnstile verification service returned status ${res.status}`,
        };
      }

      const data = (await res.json()) as { success: boolean; 'error-codes'?: string[] };
      if (!data.success) {
        return {
          success: false,
          error: data['error-codes']?.join(', ') || 'Turnstile verification failed',
        };
      }

      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        error: err.message || 'Turnstile verification failed due to network error',
      };
    }
  }
}

export class MockTurnstileVerifier implements ITurnstileVerifier {
  private validTokens: Set<string>;
  public alwaysPass: boolean;

  constructor(validTokens: string[] = ['dummy-dev-token'], alwaysPass: boolean = false) {
    this.validTokens = new Set(validTokens);
    this.alwaysPass = alwaysPass;
  }

  async verify(token: string): Promise<{ success: boolean; error?: string }> {
    if (this.alwaysPass || token === 'dummy-dev-token' || this.validTokens.has(token)) {
      return { success: true };
    }
    return {
      success: false,
      error: 'Turnstile verification failed: invalid token',
    };
  }

  addValidToken(token: string): void {
    this.validTokens.add(token);
  }
}
