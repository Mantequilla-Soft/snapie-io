'use client';
import { useEffect, useRef, useState } from 'react';
import { Box, Button, Kbd, Spinner, Text, Tooltip, VisuallyHidden } from '@chakra-ui/react';
import { keyframes } from '@emotion/react';
import { MdRecordVoiceOver } from 'react-icons/md';
import type { WhisperState } from '@/hooks/useWhisper';

const pulse = keyframes`0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.8)}`;

interface Props {
  state: WhisperState;
  hint: string | null;
  onStart: () => void;
  onStop: () => void;
  /** `compact` for small boxes like the snap composer. */
  size?: 'regular' | 'compact';
}

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function formatElapsed(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Floating speech-to-text control, pinned to the writing area's corner.
 * Styled as raised chrome (solid surface, shadow, pill shape) so it reads as
 * an input method sitting over the page, never as part of the post.
 *
 * Shortcut: Ctrl/⌘ + Shift + Space toggles it while focus is inside the
 * same composer — a page can hold several (feed + reply modal), and one
 * keystroke must not start them all.
 */
export default function WhisperPill({ state, hint, onStart, onStop, size = 'regular' }: Props) {
  const compact = size === 'compact';
  const rootRef = useRef<HTMLDivElement>(null);
  const recording = state === 'recording';
  const writing = state === 'transcribing';
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!recording) return;
    setElapsed(0);
    const started = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 500);
    return () => clearInterval(id);
  }, [recording]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !e.shiftKey || !(e.ctrlKey || e.metaKey)) return;
      const scope = rootRef.current?.parentElement;
      if (!scope || !scope.contains(document.activeElement)) return;
      e.preventDefault();
      if (recording) onStop();
      else if (!writing) onStart();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [recording, writing, onStart, onStop]);

  const mod = isMac() ? '⌘' : 'Ctrl';

  return (
    <Box
      ref={rootRef}
      position="absolute"
      right={compact ? 2 : { base: 3, md: 4 }}
      bottom={compact ? 2 : { base: 3, md: 4 }}
      zIndex={5}
      display="flex"
      flexDirection="column"
      alignItems="flex-end"
      gap={2}
      pointerEvents="none"
    >
      {hint && (
        <Text
          fontSize="xs"
          px={3}
          py={1}
          borderRadius="full"
          bg="surface"
          border="1px solid"
          borderColor="border"
          color="gray.500"
          boxShadow="sm"
          aria-live="polite"
        >
          {hint}
        </Text>
      )}
      <Tooltip
        label={
          recording ? (
            'Tap to stop. Your words land at the blinking marker.'
          ) : (
            <span>
              Whisper: speak and we type it at your cursor · <Kbd>{mod}</Kbd>+<Kbd>Shift</Kbd>+<Kbd>Space</Kbd>
            </span>
          )
        }
        openDelay={500}
        hasArrow
        placement="top-end"
      >
        <Button
          pointerEvents="auto"
          onClick={recording ? onStop : onStart}
          onMouseDown={(e) => e.preventDefault()} // keep the editor's caret where it is
          isDisabled={writing}
          aria-pressed={recording}
          borderRadius="full"
          h={compact ? '30px' : '40px'}
          px={compact ? 3 : 4}
          gap={compact ? 1.5 : 2}
          fontSize={compact ? 'xs' : 'sm'}
          fontWeight="600"
          boxShadow="0 6px 20px rgba(0,0,0,0.18), 0 1px 3px rgba(0,0,0,0.12)"
          border="1px solid"
          borderColor={recording ? 'red.400' : 'border'}
          bg={recording ? 'red.500' : 'surface'}
          color={recording ? 'white' : 'text'}
          _hover={{ bg: recording ? 'red.600' : 'muted', transform: 'translateY(-1px)' }}
          _active={{ transform: 'translateY(0)' }}
          _disabled={{ opacity: 1, cursor: 'progress' }}
          transition="all 0.15s ease"
        >
          {writing ? (
            <>
              <Spinner size="xs" />
              Writing…
            </>
          ) : recording ? (
            <>
              <Box as="span" w="9px" h="9px" borderRadius="full" bg="white" animation={`${pulse} 1.1s ease-in-out infinite`} />
              Listening <Text as="span" sx={{ fontVariantNumeric: "tabular-nums" }} opacity={0.85}>{formatElapsed(elapsed)}</Text>
              <Box as="span" w="1px" h="16px" bg="whiteAlpha.600" />
              Stop
            </>
          ) : (
            <>
              <MdRecordVoiceOver size={compact ? 15 : 18} />
              Whisper
            </>
          )}
          <VisuallyHidden>{recording ? ' — stop dictation' : writing ? '' : ' — dictate text'}</VisuallyHidden>
        </Button>
      </Tooltip>
    </Box>
  );
}
