import { describe, expect, it } from 'vitest';
import { withExplicitSslMode } from '../src/lib/database-url.js';

describe('modo SSL da conexão com o banco', () => {
  it('troca require (o que o Neon entrega) por verify-full, sem mexer no resto', () => {
    expect(withExplicitSslMode('postgresql://u:p@host.neon.tech/db?sslmode=require&channel_binding=require')).toBe(
      'postgresql://u:p@host.neon.tech/db?sslmode=verify-full&channel_binding=require',
    );
    expect(withExplicitSslMode('postgresql://u:p@h/db?a=1&sslmode=prefer')).toBe('postgresql://u:p@h/db?a=1&sslmode=verify-full');
  });

  it('não mexe em conexões sem sslmode (o banco local) nem em verify-full/disable', () => {
    for (const url of [
      'postgresql://pocket:pocket@127.0.0.1:5433/pocket_plan',
      'postgresql://u:p@h/db?sslmode=verify-full',
      'postgresql://u:p@h/db?sslmode=disable',
    ]) {
      expect(withExplicitSslMode(url)).toBe(url);
    }
  });
});
