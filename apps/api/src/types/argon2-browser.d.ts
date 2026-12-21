declare module 'argon2-browser' {
  export const ArgonType: {
    Argon2d: number;
    Argon2i: number;
    Argon2id: number;
  };
  export function hash(password: string, options: {
    type: number;
    memoryCost: number;
    timeCost: number;
    parallelism: number;
    hashLength?: number;
    saltLength?: number;
  }): Promise<string>;
  export function verify(hash: string, password: string): Promise<boolean>;
  export function unloadRuntime(): void;
}
