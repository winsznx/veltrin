// Adapted from React Bits (https://reactbits.dev), Copyright (c) 2026 David Haz, MIT + Commons Clause. See THIRD_PARTY_NOTICES.md.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "../../lib/reduced-motion.ts";
import "./bits.css";

const POOL = "0123456789abcdef";
const DURATION = 820;
/** How often the unresolved characters reshuffle. Slower than the frame rate so the scramble reads as deliberate. */
const SHUFFLE = 50;

type Scramble = { text: string; resolved: number; glyphs: string[] };

const isSpace = (char: string): boolean => /\s/.test(char);
const randomGlyph = (): string => POOL[Math.floor(Math.random() * POOL.length)] ?? "0";

function renderScramble(chars: string[], { resolved, glyphs }: Scramble): ReactNode[] {
  const out: ReactNode[] = [];
  let word: ReactNode[] = [];
  const closeWord = (index: number): void => {
    if (!word.length) return;
    out.push(
      <span key={`w${index}`} className="decrypted-text-word">
        {word}
      </span>,
    );
    word = [];
  };
  chars.forEach((char, index) => {
    if (isSpace(char)) {
      closeWord(index);
      out.push(char);
      return;
    }
    word.push(
      index < resolved ? (
        char
      ) : (
        <span key={index} className="decrypted-text-cell">
          <span className="decrypted-text-ghost">{char}</span>
          <span className="decrypted-text-glyph">{glyphs[index]}</span>
        </span>
      ),
    );
  });
  closeWord(chars.length);
  return out;
}

/**
 * Text that resolves once, left to right, from scrambled hex the first time `play` turns true.
 * Each scrambled glyph sits over a hidden copy of the real character, so the line never reflows.
 */
export function DecryptedText({ text, play, className }: { text: string; play: boolean; className?: string }): ReactNode {
  const reduced = useReducedMotion();
  const [scramble, setScramble] = useState<Scramble | null>(null);
  const done = useRef(false);

  useLayoutEffect(() => {
    if (!play || done.current) return;
    if (reduced) {
      done.current = true;
      return;
    }
    const chars = Array.from(text);
    const begin = performance.now();
    let shuffled = -Infinity;
    let raf = 0;
    const tick = (now: number): void => {
      const elapsed = now - begin;
      if (elapsed >= DURATION) {
        done.current = true;
        setScramble(null);
        return;
      }
      if (elapsed - shuffled >= SHUFFLE) {
        shuffled = elapsed;
        setScramble({ text, resolved: Math.floor((chars.length * elapsed) / DURATION), glyphs: chars.map(randomGlyph) });
      }
      raf = requestAnimationFrame(tick);
    };
    tick(begin);
    return () => {
      cancelAnimationFrame(raf);
      if (!done.current) setScramble(null);
    };
  }, [play, text, reduced]);

  const active = scramble !== null && scramble.text === text;
  return (
    <span className={className ? `decrypted-text ${className}` : "decrypted-text"}>
      {active ? (
        <>
          <span className="sr-only">{text}</span>
          <span className="decrypted-text-run" aria-hidden="true">
            {renderScramble(Array.from(text), scramble)}
          </span>
        </>
      ) : (
        text
      )}
    </span>
  );
}
