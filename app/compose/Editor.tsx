'use client';
import { uploadImageWithKeychain } from '@/lib/hive/client-functions';
import { FC, useRef, useState, useCallback, useEffect, useMemo } from "react";
import { Box, Flex, Button, useToast, IconButton, HStack, Menu, MenuButton, MenuList, MenuItem, Modal, ModalOverlay, ModalContent, ModalHeader, ModalBody, ModalCloseButton, Input, Tag, TagLabel, TagCloseButton, Wrap, WrapItem, useBreakpointValue, Text, Progress, VStack, Image } from '@chakra-ui/react';
import MentionHighlightedTextarea from '@/components/shared/MentionHighlightedTextarea';
import { FaImage, FaEye, FaCode, FaBold, FaItalic, FaLink, FaListUl, FaListOl, FaQuoteLeft, FaUnderline, FaStrikethrough, FaHeading, FaChevronDown, FaTable, FaEyeSlash, FaSmile, FaCloudUploadAlt, FaVideo, FaMicrophone, FaTimes } from 'react-icons/fa';
import AudioRecorder from '@/components/homepage/AudioRecorder';
import { uploadVideoWithThumbnail, uploadToIPFS, set3SpeakThumbnail } from '@snapie/operations/video';
import { pickVideoFile } from '@/lib/utils/pickVideoFile';
import { blockedByQuota, isUploadLimitError, type UploadLimitInfo } from '@snapie/operations/limits';
import { fetch3SpeakVideoQuota } from '@/lib/hive/client-functions';
import UploadLimitNotice from '@/components/shared/UploadLimitNotice';
import { useUploadQuota } from '@/hooks/useUploadQuota';
import { MdGif } from 'react-icons/md';
import markdownRenderer from '@/lib/utils/MarkdownRenderer';
import { SpoilerComponent } from '@/lib/utils/SpoilerRenderer';
import GiphySelector from '@/components/homepage/GiphySelector';
import { IGif } from '@giphy/js-types';
import { useDropzone } from 'react-dropzone';
import { compressImage } from '@/lib/utils/composeUtils';

/** Still images are resized to JPEG. Animated GIFs must skip compressImage —
 *  the canvas path draws one frame and the animation is gone. */
async function imageForUpload(file: File): Promise<File> {
    if (file.type === 'image/gif') return file;
    return compressImage(file);
}
import BeneficiariesInput, { Beneficiary } from '@/components/compose/BeneficiariesInput';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { getWordCount, getReadingTimeMinutes } from '@/lib/utils/readingStats';

// SDK import for markdown editing utilities
import { useEditorToolbar, ALL_COMMON_EMOJIS } from '@snapie/composer/react';
import { insertEmoji, getSelectionFromTextarea } from '@snapie/composer';
import { useWhisper } from '@/hooks/useWhisper';
import WhisperPill from '@/components/shared/WhisperPill';

// Preview Content Component with Spoiler Support
type PreviewSegment =
    | { type: 'html'; html: string }
    | { type: 'spoiler'; title: string; content: string };

const SPOILER_REGEX = />!\s*\[([^\]]+)\]\s*([\s\S]*?)(?=\n(?!>)|\n\n|$)/gm;

const PreviewContent: FC<{ markdown: string; emojiOwner?: string }> = ({ markdown, emojiOwner }) => {
    // Split into plain-markdown segments (sanitized via markdownRenderer -> DOMPurify)
    // and spoiler segments (rendered as real React components). Spoiler title/content
    // are never turned into an HTML string or assigned via element.innerHTML.
    const segments = useMemo<PreviewSegment[]>(() => {
        const parts: PreviewSegment[] = [];
        const regex = new RegExp(SPOILER_REGEX);
        let lastIndex = 0;
        let match: RegExpExecArray | null;

        while ((match = regex.exec(markdown)) !== null) {
            const [full, title, content] = match;
            if (match.index > lastIndex) {
                const plain = markdown.slice(lastIndex, match.index);
                parts.push({ type: 'html', html: markdownRenderer(plain, { defaultEmojiOwner: emojiOwner }) });
            }
            parts.push({ type: 'spoiler', title, content: content.trim() });
            lastIndex = match.index + full.length;
            if (match.index === regex.lastIndex) regex.lastIndex++;
        }
        if (lastIndex < markdown.length) {
            parts.push({ type: 'html', html: markdownRenderer(markdown.slice(lastIndex), { defaultEmojiOwner: emojiOwner }) });
        }
        return parts;
    }, [markdown, emojiOwner]);

    return (
        <Box
            sx={{
                // Base text styling
                color: 'inherit',
                fontSize: '16px',
                lineHeight: '1.6',
                '& > *': {
                    marginBottom: '16px'
                },
                // Headings
                'h1': {
                    fontSize: '2em',
                    fontWeight: 'bold',
                    marginBottom: '0.5em',
                    marginTop: '0.5em'
                },
                'h2': {
                    fontSize: '1.5em',
                    fontWeight: 'bold',
                    marginBottom: '0.5em',
                    marginTop: '0.5em'
                },
                'h3': {
                    fontSize: '1.25em',
                    fontWeight: 'bold',
                    marginBottom: '0.5em',
                    marginTop: '0.5em'
                },
                // Paragraphs
                'p': {
                    marginBottom: '1em',
                    lineHeight: '1.6'
                },
                // Bold and italic
                'strong, b': {
                    fontWeight: 'bold'
                },
                'em, i': {
                    fontStyle: 'italic'
                },
                // Underline
                'u': {
                    textDecoration: 'underline'
                },
                // Links
                'a': {
                    color: 'var(--chakra-colors-primary)',
                    textDecoration: 'underline',
                    '&:hover': {
                        color: 'var(--chakra-colors-accent)'
                    }
                },
                // Code blocks
                'pre': {
                    backgroundColor: '#f6f8fa',
                    border: '1px solid #e1e4e8',
                    borderRadius: '6px',
                    padding: '16px',
                    overflow: 'auto',
                    fontFamily: 'Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
                    fontSize: '14px',
                    lineHeight: '1.45'
                },
                'code': {
                    backgroundColor: '#f6f8fa',
                    padding: '2px 4px',
                    borderRadius: '3px',
                    fontFamily: 'Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
                    fontSize: '85%'
                },
                // Lists
                'ul': {
                    paddingLeft: '2em',
                    marginBottom: '16px',
                    listStyleType: 'disc',
                    marginLeft: '1em'
                },
                'ol': {
                    paddingLeft: '2em',
                    marginBottom: '16px',
                    listStyleType: 'decimal',
                    marginLeft: '1em'
                },
                'li': {
                    marginBottom: '4px',
                    display: 'list-item'
                },
                // Blockquotes
                'blockquote': {
                    borderLeft: '4px solid #ddd',
                    paddingLeft: '16px',
                    marginLeft: '0',
                    marginRight: '0',
                    marginTop: '16px',
                    marginBottom: '16px',
                    fontStyle: 'italic',
                    color: '#666',
                    backgroundColor: '#f9f9f9',
                    padding: '12px 16px'
                },
                'blockquote p': {
                    margin: '0'
                },
                // Images
                'img': {
                    maxWidth: '100%',
                    height: 'auto',
                    borderRadius: '8px',
                    marginTop: '1em',
                    marginBottom: '1em'
                }
            }}
        >
            {segments.map((seg, i) =>
                seg.type === 'spoiler' ? (
                    <SpoilerComponent key={i} title={seg.title} content={seg.content} emojiOwner={emojiOwner} />
                ) : (
                    <Box key={i} as="span" dangerouslySetInnerHTML={{ __html: seg.html }} />
                )
            )}
        </Box>
    );
};

interface EditorProps {
  markdown: string;
  setMarkdown: (markdown: string) => void;
  title: string;
  setTitle: (title: string) => void;
  hashtagInput: string;
  setHashtagInput: (input: string) => void;
  hashtags: string[];
  setHashtags: (hashtags: string[]) => void;
  beneficiaries: Beneficiary[];
  setBeneficiaries: (beneficiaries: Beneficiary[]) => void;
  lockedAccounts?: string[];
  onSubmit: () => void;
  /** Opens scheduling; the Schedule button is hidden when absent. */
  onSchedule?: () => void;
  isSubmitting?: boolean;
  onVideoEmbedUrlChange?: (url: string | null) => void;
  onAudioEmbedUrlChange?: (url: string | null) => void;
  onVideoThumbnailChange?: (url: string | null) => void;
  /** Pre-attached video (e.g. a hangout recording handed off before the
   *  editor mounted) — the editor doesn't own the upload, just reflects it. */
  initialVideoEmbedUrl?: string | null;
  initialVideoThumbnail?: string | null;
  selectedCommunity?: string;
  onCommunityChange?: (id: string) => void;
  communityOptions?: { id: string; title: string }[];
  draftRestored?: boolean;
  onDiscardDraft?: () => void;
}

const Editor: FC<EditorProps> = ({ markdown, setMarkdown, title, setTitle, hashtagInput, setHashtagInput, hashtags, setHashtags, beneficiaries, setBeneficiaries, lockedAccounts, onSubmit, onSchedule, isSubmitting = false, onVideoEmbedUrlChange, onAudioEmbedUrlChange, onVideoThumbnailChange, initialVideoEmbedUrl, initialVideoThumbnail, selectedCommunity, onCommunityChange, communityOptions, draftRestored, onDiscardDraft }) => {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const toast = useToast();
    const wordCount = useMemo(() => getWordCount(markdown), [markdown]);
    const readingTime = useMemo(() => getReadingTimeMinutes(wordCount), [wordCount]);
    const isMobile = useBreakpointValue({ base: true, sm: false }, { ssr: false });
    const [viewMode, setViewMode] = useState<'editor' | 'preview' | 'split'>(isMobile ? 'editor' : 'split');
    const [spoilerStates, setSpoilerStates] = useState<{[key: string]: boolean}>({});
    const [isGiphyModalOpen, setGiphyModalOpen] = useState(false);
    const [isUploading, setIsUploading] = useState(false);

    // Video/audio state
    const [selectedVideo, setSelectedVideo] = useState<File | null>(null);
    const [videoUploadProgress, setVideoUploadProgress] = useState(0);
    const [videoEmbedUrl, setVideoEmbedUrl] = useState<string | null>(null);
    const [videoId, setVideoId] = useState<string | null>(null);
    const [videoThumbnailUrl, setVideoThumbnailUrl] = useState<string | null>(null);
    const [isUpdatingThumbnail, setIsUpdatingThumbnail] = useState(false);
    const [audioEmbedUrl, setAudioEmbedUrl] = useState<string | null>(null);
    const [audioType, setAudioType] = useState<string | null>(null);
    const [isAudioRecorderOpen, setAudioRecorderOpen] = useState(false);

    const { username: user } = useCurrentUser();

    // Free-account video allowance, read when the editor opens so a used-up
    // day shows before the file is picked. Unknown = no limit known.
    const videoQuota = useUploadQuota(user, fetch3SpeakVideoQuota);
    const { prefetch: prefetchVideoQuota } = videoQuota;
    useEffect(() => {
        void prefetchVideoQuota();
    }, [prefetchVideoQuota]);
    const [videoLimitNotice, setVideoLimitNotice] = useState<UploadLimitInfo | null>(null);

    // Reflect a video attached upstream (e.g. a hangout recording handed
    // off before this component mounted) — there's no File object for it,
    // just the already-uploaded embed URL.
    useEffect(() => {
        if (initialVideoEmbedUrl) {
            setVideoEmbedUrl(initialVideoEmbedUrl);
            setVideoThumbnailUrl(initialVideoThumbnail ?? null);
        }
    }, [initialVideoEmbedUrl, initialVideoThumbnail]);

    // Use SDK toolbar hook for markdown editing
    const toolbar = useEditorToolbar(textareaRef, markdown, setMarkdown);

    // Whisper (speech-to-text). Reads the live textarea rather than the
    // `markdown` prop: text arrives seconds after the click, and the writer
    // may have typed or moved the cursor since.
    const markdownRef = useRef(markdown);
    markdownRef.current = markdown;
    //
    // Each piece is written to the DOM (and markdownRef) right away: pieces
    // can land back to back before React re-renders, and the next one must
    // build on this one rather than on the last render's text. Never calls
    // focus() — a writer who moved to the title field keeps typing there.
    const insertDictation = useCallback((text: string) => {
        const el = textareaRef.current;
        if (!el) {
            // Preview mode unmounts the textarea: append instead.
            const prev = markdownRef.current;
            const next = prev + (prev && !/\s$/.test(prev) ? ' ' : '') + text + ' ';
            markdownRef.current = next;
            setMarkdown(next);
            return;
        }
        const sel = getSelectionFromTextarea(el);
        const before = el.value.slice(0, sel.start);
        const piece = (before && !/\s$/.test(before) ? ' ' : '') + text + ' ';
        const { text: next, cursorPosition } = insertEmoji(el.value, sel, piece);
        el.value = next;
        el.setSelectionRange(cursorPosition, cursorPosition);
        markdownRef.current = next;
        setMarkdown(next);
        // React's commit re-sets .value, which can reset the caret in some
        // engines (see applyToTextarea) — put it back unless the writer has
        // typed since.
        requestAnimationFrame(() => {
            if (el.value === next) el.setSelectionRange(cursorPosition, cursorPosition);
        });
    }, [setMarkdown]);
    const whisper = useWhisper({
        username: user,
        onText: insertDictation,
        onError: (message) => toast({ title: 'Whisper', description: message, status: 'error', duration: 5000, isClosable: true }),
    });
    // Preview hides the pill (and its Stop). Stop recording rather than keep
    // listening invisibly; the last piece still arrives and is appended.
    const { state: whisperState, stop: stopWhisper } = whisper;
    useEffect(() => {
        if (viewMode === 'preview' && whisperState === 'recording') stopWhisper();
    }, [viewMode, whisperState, stopWhisper]);

    // Hashtag handlers.
    // Mobile virtual keyboards don't reliably fire a keydown with key === " "
    // for the space bar (IME composition often reports keyCode 229 /
    // "Unidentified"), so committing tags from onKeyDown silently drops every
    // tag on mobile. Instead react to the actual value, which mobile keyboards
    // do update correctly, and split on whitespace/commas as they appear.
    const handleHashtagChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const value = e.target.value;
        if (!/[\s,]/.test(value)) {
            setHashtagInput(value);
            return;
        }
        const endsWithDelimiter = /[\s,]$/.test(value);
        const parts = value.split(/[\s,]+/).filter(Boolean);
        const remainder = endsWithDelimiter ? "" : parts.pop() || "";
        if (parts.length) {
            setHashtags([...hashtags, ...parts]);
        }
        setHashtagInput(remainder);
    };

    const handleHashtagKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        const { key } = e;
        if (key === "Backspace" && !hashtagInput && hashtags.length) {
            setHashtags(hashtags.slice(0, -1));
        }
    };

    const commitPendingHashtag = () => {
        if (hashtagInput.trim()) {
            setHashtags([...hashtags, hashtagInput.trim()]);
            setHashtagInput("");
        }
    };

    const removeHashtag = (index: number) => {
        setHashtags(hashtags.filter((_, i) => i !== index));
    };
    
    // Handle mobile changes - switch to editor if mobile and currently in split
    useEffect(() => {
        if (isMobile && viewMode === 'split') {
            setViewMode('editor');
        }
    }, [isMobile, viewMode]);

    // Handle drag & drop image uploads
    const onDrop = useCallback(async (acceptedFiles: File[]) => {
        if (!user) {
            toast({
                title: "Not Logged In",
                description: "Please log in to upload images",
                status: "error",
                duration: 3000,
                isClosable: true,
            });
            return;
        }
        
        for (const file of acceptedFiles) {
            try {
                setIsUploading(true);
                
                toast({
                    title: "Compressing and uploading...",
                    description: `Processing ${file.name}`,
                    status: "info",
                    duration: 2000,
                    isClosable: true,
                });

                // Compress stills before upload. GIFs skip the canvas path.
                const compressedFile = await imageForUpload(file);
                
                // Upload using user's own signature via Keychain
                const url = await uploadImageWithKeychain(compressedFile, user);
                
                // Insert image using SDK
                toolbar.image(url, file.name);

                toast({
                    title: "Success!",
                    description: `${file.name} uploaded successfully`,
                    status: "success",
                    duration: 2000,
                    isClosable: true,
                });
            } catch (error) {
                console.error('Upload error:', error);
                toast({
                    title: "Upload Failed",
                    description: error instanceof Error ? error.message : `Failed to upload ${file.name}`,
                    status: "error",
                    duration: 3000,
                    isClosable: true,
                });
            } finally {
                setIsUploading(false);
            }
        }
    }, [toast, toolbar, user]); // markdown and setMarkdown excluded - using functional update pattern

    const handlePaste = useCallback((e: React.ClipboardEvent<HTMLTextAreaElement>) => {
        const files = Array.from(e.clipboardData?.items ?? [])
            .filter(item => item.type.startsWith('image/'))
            .map(item => item.getAsFile())
            .filter((f): f is File => f !== null);
        if (files.length === 0) return;
        e.preventDefault();
        onDrop(files);
    }, [onDrop]);

    const { getRootProps, getInputProps, isDragActive } = useDropzone({
        onDrop,
        accept: {
            'image/*': ['.png', '.jpg', '.jpeg', '.gif', '.webp']
        },
        noClick: true, // Don't open file picker on click
        noKeyboard: true,
    });

    // Custom image upload handler - uses user's posting key via Keychain
    const handleImageUpload = useCallback(async (file: File): Promise<string> => {
        if (!user) {
            throw new Error('Please log in to upload images');
        }
        
        try {
            // Upload using user's own signature via Keychain
            const uploadUrl = await uploadImageWithKeychain(file, user);
            return uploadUrl;
        } catch (error) {
            console.error('Image upload failed:', error);
            toast({
                title: "Upload Failed",
                description: error instanceof Error ? error.message : "Failed to upload image. Please try again.",
                status: "error",
                duration: 3000,
                isClosable: true,
            });
            throw error;
        }
    }, [toast, user]);

    // Toolbar actions using SDK
    const handleBold = () => toolbar.bold();
    const handleItalic = () => toolbar.italic();
    const handleUnderline = () => toolbar.underline();
    const handleStrikethrough = () => toolbar.strikethrough();
    const handleLink = () => toolbar.link();
    const handleBulletList = () => toolbar.bulletList();
    const handleNumberedList = () => toolbar.numberedList();
    const handleQuote = () => toolbar.blockquote();
    const handleCodeBlock = () => toolbar.codeBlock();
    const handleTable = () => toolbar.table(2, 2);
    const handleSpoiler = () => toolbar.spoiler('Hidden Spoiler Text');
    
    // Chakra's Menu unconditionally refocuses its own trigger button when it
    // closes (no config prop for this in the installed Chakra version), which
    // races with — and can beat — applyToTextarea's own textarea.focus()
    // call, leaving focus stuck on the "H"/emoji button instead of back in
    // the editor. Re-focusing one macrotask later guarantees this runs after
    // Chakra's own focus-restore has already happened.
    const refocusEditor = () => {
        setTimeout(() => textareaRef.current?.focus(), 0);
    };

    // Header actions using SDK
    const handleHeader1 = () => { toolbar.header(1); refocusEditor(); };
    const handleHeader2 = () => { toolbar.header(2); refocusEditor(); };
    const handleHeader3 = () => { toolbar.header(3); refocusEditor(); };
    const handleHeader4 = () => { toolbar.header(4); refocusEditor(); };
    const handleHeader5 = () => { toolbar.header(5); refocusEditor(); };
    const handleHeader6 = () => { toolbar.header(6); refocusEditor(); };

    // Handle emoji selection using SDK
    const handleEmojiClick = (emoji: string) => {
        toolbar.emoji(emoji);
        refocusEditor();
    };

    // Handle video selection and upload to 3Speak (not marked as short)
    const handleVideoClick = async () => {
        if (!user) {
            toast({ title: 'Not Logged In', description: 'Please log in to upload videos.', status: 'error', duration: 3000, isClosable: true });
            return;
        }
        const known = blockedByQuota(videoQuota.quota, 'video', user);
        if (known) {
            setVideoLimitNotice(known);
            return;
        }
        const file = await pickVideoFile();
        if (!file) return;
        setVideoLimitNotice(null);
        const blocked = blockedByQuota(await videoQuota.prefetch(), 'video', user);
        if (blocked) {
            setVideoLimitNotice(blocked);
            return;
        }
        if (file.size > 500 * 1024 * 1024) {
            toast({ title: 'File Too Large', description: 'Maximum video size is 500 MB.', status: 'error', duration: 3000, isClosable: true });
            return;
        }
        const apiKey = process.env.NEXT_PUBLIC_3SPEAK_API_KEY || '';
        if (!apiKey) {
            toast({ title: 'Config Error', description: '3Speak API key not configured.', status: 'error', duration: 3000, isClosable: true });
            return;
        }
        setSelectedVideo(file);
        setVideoUploadProgress(1);
        try {
            const result = await uploadVideoWithThumbnail(file, {
                apiKey,
                owner: user,
                appName: 'snapie',
                isShort: false,
                onProgress: (progress) => setVideoUploadProgress(progress),
                uploadThumbnail: async (blob) => {
                    try {
                        const thumbFile = new File([blob], `${file.name}_thumb.jpg`, { type: 'image/jpeg' });
                        return await uploadImageWithKeychain(thumbFile, user);
                    } catch {
                        return uploadToIPFS(blob);
                    }
                },
            });
            videoQuota.invalidate();
            setVideoEmbedUrl(result.embedUrl);
            setVideoId(result.videoId);
            setVideoThumbnailUrl(result.thumbnailUrl ?? null);
            onVideoThumbnailChange?.(result.thumbnailUrl ?? null);
            onVideoEmbedUrlChange?.(result.embedUrl);
            toast({ title: 'Video Uploaded', description: 'Video will be embedded in your post.', status: 'success', duration: 3000, isClosable: true });
        } catch (error) {
            if (isUploadLimitError(error)) {
                // Refused before any bytes were sent. No retry and no other
                // upload path; title and body stay as they are.
                setVideoLimitNotice(error.info);
                videoQuota.invalidate();
                setSelectedVideo(null);
                setVideoUploadProgress(0);
                return;
            }
            console.error('Video upload failed:', error);
            toast({ title: 'Video Upload Failed', description: error instanceof Error ? error.message : 'Please try again.', status: 'error', duration: 4000, isClosable: true });
            setSelectedVideo(null);
            setVideoUploadProgress(0);
        }
    };

    const handleRemoveVideo = () => {
        setSelectedVideo(null);
        setVideoEmbedUrl(null);
        setVideoId(null);
        setVideoThumbnailUrl(null);
        onVideoThumbnailChange?.(null);
        setVideoUploadProgress(0);
        onVideoEmbedUrlChange?.(null);
    };

    const handleThumbnailChange = () => {
        if (!videoId || !user) return;
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = async (e) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (!file) return;
            const apiKey = process.env.NEXT_PUBLIC_3SPEAK_API_KEY || '';
            setIsUpdatingThumbnail(true);
            try {
                const compressed = await imageForUpload(file);
                let thumbUrl: string;
                try {
                    thumbUrl = await uploadImageWithKeychain(compressed, user);
                } catch {
                    thumbUrl = await uploadToIPFS(compressed);
                }
                await set3SpeakThumbnail(videoId, thumbUrl, apiKey);
                setVideoThumbnailUrl(thumbUrl);
                onVideoThumbnailChange?.(thumbUrl);
                toast({ title: 'Thumbnail updated', status: 'success', duration: 2000, isClosable: true });
            } catch (error) {
                toast({ title: 'Thumbnail update failed', description: error instanceof Error ? error.message : 'Please try again.', status: 'error', duration: 3000, isClosable: true });
            } finally {
                setIsUpdatingThumbnail(false);
            }
        };
        input.click();
    };

    const AUDIO_TYPE_TAGS = ['podcast', 'music', 'voice-note', 'audio'];

    const AUDIO_TYPES = [
        { id: 'podcast',    label: 'Podcast',    icon: '🎙️' },
        { id: 'music',      label: 'Music',      icon: '🎵' },
        { id: 'voice-note', label: 'Voice Note', icon: '🎤' },
        { id: 'other',      label: 'Other',      icon: '🔊' },
    ] as const;

    const handleAudioRecorded = (playUrl: string) => {
        setAudioEmbedUrl(playUrl);
        setAudioType(null);
        onAudioEmbedUrlChange?.(playUrl);
    };

    const handleRemoveAudio = () => {
        setAudioEmbedUrl(null);
        setAudioType(null);
        onAudioEmbedUrlChange?.(null);
        setHashtags(hashtags.filter(t => !AUDIO_TYPE_TAGS.includes(t)));
    };

    const handleSelectAudioType = (type: string) => {
        setAudioType(type);
        const tag = type === 'other' ? 'audio' : type;
        setHashtags([...hashtags.filter(t => !AUDIO_TYPE_TAGS.includes(t)), tag]);
    };

    // Handle image upload
    const handleImageClick = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = async (e) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (file) {
                if (!user) {
                    toast({
                        title: "Not Logged In",
                        description: "Please log in to upload images.",
                        status: "error",
                        duration: 3000,
                        isClosable: true,
                    });
                    return;
                }
                
                try {
                    toast({
                        title: "Compressing and uploading...",
                        description: "Please wait while we process your image.",
                        status: "info",
                        duration: 2000,
                        isClosable: true,
                    });
                    
                    // Compress stills. GIFs are uploaded unchanged.
                    const compressedFile = await imageForUpload(file);
                    
                    // Upload with user's signature via Keychain
                    const url = await uploadImageWithKeychain(compressedFile, user);
                    
                    // Insert using SDK
                    toolbar.image(url, file.name);

                    toast({
                        title: "Success!",
                        description: "Image uploaded successfully.",
                        status: "success",
                        duration: 2000,
                        isClosable: true,
                    });
                } catch (error) {
                    console.error('Image upload failed:', error);
                    toast({
                        title: "Upload Failed",
                        description: error instanceof Error ? error.message : "Failed to upload image",
                        status: "error",
                        duration: 3000,
                        isClosable: true,
                    });
                }
            }
        };
        input.click();
    };

    return (
        <Box h="100%" w="100%">
            {/* View Mode Controls */}
            <Flex mb={2} gap={2} justify="center" align="center">
                <Button
                    leftIcon={<FaCode />}
                    size="sm"
                    variant="ghost"
                    bg={viewMode === 'editor' ? 'muted' : 'transparent'}
                    color="text"
                    _hover={{ bg: 'muted' }}
                    onClick={() => setViewMode('editor')}
                >
                    Editor
                </Button>
                {!isMobile && (
                    <Button
                        leftIcon={<FaEye />}
                        size="sm"
                        variant="ghost"
                        bg={viewMode === 'split' ? 'muted' : 'transparent'}
                        color="text"
                        _hover={{ bg: 'muted' }}
                        onClick={() => setViewMode('split')}
                    >
                        Split
                    </Button>
                )}
                <Button
                    leftIcon={<FaEye />}
                    size="sm"
                    variant="ghost"
                    bg={viewMode === 'preview' ? 'muted' : 'transparent'}
                    color="text"
                    _hover={{ bg: 'muted' }}
                    onClick={() => setViewMode('preview')}
                >
                    Preview
                </Button>
            </Flex>

            {/* Editor Content */}
            <Flex h="calc(100% - 50px)" gap={2}>
                {/* Left Panel - Editor Side */}
                {(viewMode === 'editor' || viewMode === 'split') && (
                    <Box 
                        flex={viewMode === 'split' ? 1 : 'auto'} 
                        h="100%"
                        display="flex"
                        flexDirection="column"
                        gap={2}
                        overflowY="auto"
                        pr={2}
                    >
                        {/* Draft restored banner */}
                        {draftRestored && (
                            <Flex
                                px={3}
                                py={2}
                                bg="muted"
                                borderRadius="10px"
                                align="center"
                                justify="space-between"
                                fontSize="xs"
                                color="overlay.500"
                            >
                                <Text>Draft restored — your previous work is back.</Text>
                                <Button
                                    size="xs"
                                    variant="ghost"
                                    color="overlay.500"
                                    _hover={{ color: 'text', bg: 'background' }}
                                    onClick={onDiscardDraft}
                                >
                                    Discard
                                </Button>
                            </Flex>
                        )}

                        {/* Title Input */}
                        <Box
                            border="1px solid"
                            borderColor="border"
                            borderRadius="10px"
                            bg="background"
                        >
                            <Input
                                placeholder="Enter post title"
                                value={title}
                                onChange={(e) => setTitle(e.target.value)}
                                size="md"
                                border="none"
                                borderRadius="10px"
                                fontWeight="semibold"
                                fontSize="lg"
                                px={3}
                                py={2}
                                bg="background"
                                color="text"
                                _focus={{ boxShadow: 'none', borderColor: 'primary' }}
                                _placeholder={{ color: 'gray.500' }}
                            />
                        </Box>
                        
                        {/* Community Selector — only shown in compose (not edit) */}
                        {communityOptions && communityOptions.length > 0 && (
                            <Flex
                                border="1px solid"
                                borderColor="border"
                                borderRadius="10px"
                                bg="background"
                                overflow="hidden"
                                flexShrink={0}
                                align="center"
                                px={3}
                                gap={2}
                            >
                                <Text fontSize="xs" color="gray.500" whiteSpace="nowrap" flexShrink={0}>
                                    Post to
                                </Text>
                                <Menu>
                                    <MenuButton
                                        as={Button}
                                        rightIcon={<FaChevronDown size={10} />}
                                        size="sm"
                                        variant="ghost"
                                        color="text"
                                        fontWeight="normal"
                                        flex={1}
                                        textAlign="left"
                                        px={1}
                                        _focus={{ boxShadow: 'none' }}
                                    >
                                        {communityOptions.find(c => c.id === selectedCommunity)?.title ?? communityOptions[0]?.title}
                                    </MenuButton>
                                    <MenuList>
                                        {communityOptions.map((c) => (
                                            <MenuItem key={c.id} onClick={() => onCommunityChange?.(c.id)}>
                                                {c.title}
                                            </MenuItem>
                                        ))}
                                    </MenuList>
                                </Menu>
                            </Flex>
                        )}

                        {/* Markdown Editor Panel — minH keeps the writing area usable on
                            short viewports; sections below it scroll instead of crushing it */}
                        <Box
                            h="100%"
                            minH="300px"
                            border="1px solid"
                            borderColor="border"
                            borderRadius="10px"
                            display="flex"
                            flexDirection="column"
                            bg="background"
                            overflow="hidden"
                    >
                        <Box 
                            bg="muted" 
                            px={3} 
                            py={2} 
                            borderBottom="1px solid" 
                            borderColor="border"
                            display="flex"
                            alignItems="center"
                            gap={0.5}
                            flexWrap="wrap"
                        >
                            {/* Header Dropdown */}
                            <Menu>
                                <MenuButton
                                    as={Button}
                                    size="xs"
                                    variant="ghost"
                                    rightIcon={<FaChevronDown />}
                                    minW="auto"
                                    px={2}
                                    fontSize="sm"
                                    fontWeight="bold"
                                    color="text"
                                >
                                    H
                                </MenuButton>
                                <MenuList bg="muted" borderColor="border">
                                    <MenuItem onClick={handleHeader1} fontSize="xl" fontWeight="bold" bg="muted" color="text" _hover={{ bg: "background" }}>
                                        H1 - Large Heading
                                    </MenuItem>
                                    <MenuItem onClick={handleHeader2} fontSize="lg" fontWeight="bold" bg="muted" color="text" _hover={{ bg: "background" }}>
                                        H2 - Medium Heading
                                    </MenuItem>
                                    <MenuItem onClick={handleHeader3} fontSize="md" fontWeight="bold" bg="muted" color="text" _hover={{ bg: "background" }}>
                                        H3 - Small Heading
                                    </MenuItem>
                                    <MenuItem onClick={handleHeader4} fontSize="sm" fontWeight="bold" bg="muted" color="text" _hover={{ bg: "background" }}>
                                        H4 - Extra Small
                                    </MenuItem>
                                    <MenuItem onClick={handleHeader5} fontSize="xs" fontWeight="bold" bg="muted" color="text" _hover={{ bg: "background" }}>
                                        H5 - Tiny
                                    </MenuItem>
                                    <MenuItem onClick={handleHeader6} fontSize="xs" fontWeight="normal" bg="muted" color="text" _hover={{ bg: "background" }}>
                                        H6 - Minimal
                                    </MenuItem>
                                </MenuList>
                            </Menu>
                            
                            <IconButton
                                aria-label="Bold"
                                icon={<FaBold />}
                                size="xs"
                                variant="ghost"
                                onClick={handleBold}
                                color="text"
                            />
                            <IconButton
                                aria-label="Italic"
                                icon={<FaItalic />}
                                size="xs"
                                variant="ghost"
                                onClick={handleItalic}
                                color="text"
                            />
                            <IconButton
                                aria-label="Underline"
                                icon={<FaUnderline />}
                                size="xs"
                                variant="ghost"
                                onClick={handleUnderline}
                                color="text"
                            />
                            <IconButton
                                aria-label="Strikethrough"
                                icon={<FaStrikethrough />}
                                size="xs"
                                variant="ghost"
                                onClick={handleStrikethrough}
                                color="text"
                            />
                            <IconButton
                                aria-label="Link"
                                icon={<FaLink />}
                                size="xs"
                                variant="ghost"
                                onClick={handleLink}
                                color="text"
                            />
                            <IconButton
                                aria-label="Bullet List"
                                icon={<FaListUl />}
                                size="xs"
                                variant="ghost"
                                onClick={handleBulletList}
                                color="text"
                            />
                            <IconButton
                                aria-label="Numbered List"
                                icon={<FaListOl />}
                                size="xs"
                                variant="ghost"
                                onClick={handleNumberedList}
                                color="text"
                            />
                            <IconButton
                                aria-label="Quote"
                                icon={<FaQuoteLeft />}
                                size="xs"
                                variant="ghost"
                                onClick={handleQuote}
                                color="text"
                            />
                            <IconButton
                                aria-label="Code Block"
                                icon={<FaCode />}
                                size="xs"
                                variant="ghost"
                                onClick={handleCodeBlock}
                                color="text"
                            />
                            <IconButton
                                aria-label="Table"
                                icon={<FaTable />}
                                size="xs"
                                variant="ghost"
                                onClick={handleTable}
                                color="text"
                            />
                            <IconButton
                                aria-label="Spoiler"
                                icon={<FaEyeSlash />}
                                size="xs"
                                variant="ghost"
                                onClick={handleSpoiler}
                                color="text"
                            />
                            {/* Emoji Picker */}
                            <Menu>
                                <MenuButton
                                    as={IconButton}
                                    aria-label="Emoji"
                                    icon={<FaSmile />}
                                    size="xs"
                                    variant="ghost"
                                    color="text"
                                />
                                <MenuList maxH="200px" overflowY="auto" display="grid" gridTemplateColumns="repeat(6, 1fr)" gap={1} p={2} bg="muted" borderColor="border">
                                    {ALL_COMMON_EMOJIS.map((emoji, index) => (
                                        <MenuItem
                                            key={index}
                                            onClick={() => handleEmojiClick(emoji)}
                                            minH="32px"
                                            w="32px"
                                            display="flex"
                                            alignItems="center"
                                            justifyContent="center"
                                            fontSize="lg"
                                            p={1}
                                        >
                                            {emoji}
                                        </MenuItem>
                                    ))}
                                </MenuList>
                            </Menu>
                            {/* Giphy Button */}
                            <IconButton
                                aria-label="Add GIF"
                                icon={<MdGif size={16} />}
                                size="xs"
                                variant="ghost"
                                onClick={() => setGiphyModalOpen(!isGiphyModalOpen)}
                                color="text"
                            />
                            <IconButton
                                aria-label="Upload Image"
                                icon={<FaImage />}
                                size="xs"
                                variant="ghost"
                                onClick={handleImageClick}
                                color="text"
                            />
                            <IconButton
                                aria-label="Upload Video"
                                icon={<FaVideo />}
                                size="xs"
                                variant="ghost"
                                onClick={handleVideoClick}
                                color="text"
                                isDisabled={!!selectedVideo || !!videoEmbedUrl}
                                title="Upload video to 3Speak"
                            />
                            <IconButton
                                aria-label="Record Audio"
                                icon={<FaMicrophone />}
                                size="xs"
                                variant="ghost"
                                onClick={() => setAudioRecorderOpen(true)}
                                color="text"
                                isDisabled={!!audioEmbedUrl}
                                title="Attach audio: record or upload a clip"
                            />
                        </Box>
                        <Box {...getRootProps()} position="relative" flex="1">
                            <input {...getInputProps()} />
                            <MentionHighlightedTextarea
                                ref={textareaRef}
                                value={markdown}
                                onChange={(e) => setMarkdown(e.target.value)}
                                onPaste={handlePaste}
                                placeholder="Write your markdown here... (or drag & drop images, or Whisper it)"
                                className="markdown-editor"
                                wrapperProps={{ h: '100%' }}
                                border="none"
                                borderRadius="0"
                                resize="none"
                                fontFamily="mono"
                                fontSize="sm"
                                p={4}
                                // Room under the last line for the floating Whisper pill.
                                pb={whisper.supported ? 20 : 4}
                                bg="transparent"
                                color="inherit"
                                overflowY="auto"
                                _focus={{ boxShadow: 'none' }}
                                _placeholder={{ color: 'gray.500' }}
                                insertionMarker={
                                    whisper.state === 'recording' ? 'listening'
                                        : whisper.state === 'transcribing' ? 'writing'
                                            : null
                                }
                            />
                            {whisper.supported && (
                                <WhisperPill
                                    state={whisper.state}
                                    hint={whisper.hint}
                                    onStart={whisper.start}
                                    onStop={whisper.stop}
                                />
                            )}
                            {isDragActive && (
                                <Flex
                                    position="absolute"
                                    top="0"
                                    left="0"
                                    right="0"
                                    bottom="0"
                                    bg="rgba(0, 168, 255, 0.08)"
                                    border="2px dashed"
                                    borderColor="primary"
                                    borderRadius="10px"
                                    align="center"
                                    justify="center"
                                    pointerEvents="none"
                                    zIndex="10"
                                >
                                    <Box textAlign="center">
                                        <FaCloudUploadAlt size={48} color="var(--chakra-colors-primary)" />
                                        <Text mt={2} fontSize="lg" fontWeight="bold" color="primary">
                                            Drop images here
                                        </Text>
                                    </Box>
                                </Flex>
                            )}
                            {isUploading && (
                                <Flex
                                    position="absolute"
                                    top="50%"
                                    left="50%"
                                    transform="translate(-50%, -50%)"
                                    bg="blackAlpha.700"
                                    color="text"
                                    px={6}
                                    py={3}
                                    borderRadius="10px"
                                    zIndex="20"
                                >
                                    <Text>Uploading...</Text>
                                </Flex>
                            )}
                        </Box>
                        <Flex
                            px={3}
                            py={1}
                            borderTop="1px solid"
                            borderColor="border"
                            justify="flex-end"
                            flexShrink={0}
                        >
                            <Text fontSize="xs" color="gray.500">
                                {wordCount.toLocaleString()} {wordCount === 1 ? 'word' : 'words'} · {readingTime} min read
                            </Text>
                        </Flex>
                        </Box>

                        {videoLimitNotice && (
                            <UploadLimitNotice info={videoLimitNotice} onClose={() => setVideoLimitNotice(null)} />
                        )}

                        {/* Media Attachments */}
                        {(selectedVideo || videoEmbedUrl || audioEmbedUrl) && (
                            <VStack spacing={2} align="stretch">
                                {(selectedVideo || videoEmbedUrl) && (
                                    <Box border="1px solid" borderColor="border" borderRadius="10px" bg="background" p={3}>
                                        <HStack justify="space-between" mb={2}>
                                            <HStack spacing={2}>
                                                <FaVideo />
                                                <Text fontSize="sm" fontWeight="medium" isTruncated maxW="220px">
                                                    {selectedVideo ? selectedVideo.name : 'Attached video'}
                                                </Text>
                                            </HStack>
                                            <HStack spacing={2}>
                                                {videoEmbedUrl && <Text fontSize="xs" color="green.400">✓ Ready</Text>}
                                                <IconButton
                                                    aria-label="Remove video"
                                                    icon={<FaTimes />}
                                                    size="xs"
                                                    variant="ghost"
                                                    onClick={handleRemoveVideo}
                                                    isDisabled={videoUploadProgress > 0 && !videoEmbedUrl}
                                                />
                                            </HStack>
                                        </HStack>
                                        {videoUploadProgress > 0 && !videoEmbedUrl && (
                                            <Box>
                                                <Progress value={videoUploadProgress} size="xs" borderRadius="full" sx={{ '& > div': { background: 'var(--chakra-colors-primary)' } }} />
                                                <Text fontSize="xs" mt={1} color="gray.500">
                                                    {videoUploadProgress >= 100 ? 'Processing video…' : `${videoUploadProgress}% uploaded`}
                                                </Text>
                                            </Box>
                                        )}
                                        {videoEmbedUrl && (
                                            <HStack spacing={3} mt={1}>
                                                {videoThumbnailUrl && (
                                                    <Image
                                                        src={videoThumbnailUrl}
                                                        alt="Video thumbnail"
                                                        boxSize="64px"
                                                        objectFit="cover"
                                                        borderRadius="10px"
                                                        flexShrink={0}
                                                    />
                                                )}
                                                {videoId && (
                                                    <Button
                                                        size="xs"
                                                        variant="outline"
                                                        leftIcon={<FaImage />}
                                                        onClick={handleThumbnailChange}
                                                        isLoading={isUpdatingThumbnail}
                                                        loadingText="Updating..."
                                                    >
                                                        {videoThumbnailUrl ? 'Change thumbnail' : 'Set thumbnail'}
                                                    </Button>
                                                )}
                                            </HStack>
                                        )}
                                    </Box>
                                )}
                                {audioEmbedUrl && (
                                    <Box border="1px solid" borderColor="border" borderRadius="10px" bg="background" p={3}>
                                        <HStack justify="space-between" mb={2}>
                                            <HStack spacing={2}>
                                                <FaMicrophone />
                                                <Text fontSize="sm" fontWeight="medium">Audio Recording</Text>
                                                <Text fontSize="xs" color="green.400">✓ Ready</Text>
                                            </HStack>
                                            <IconButton
                                                aria-label="Remove audio"
                                                icon={<FaTimes />}
                                                size="xs"
                                                variant="ghost"
                                                onClick={handleRemoveAudio}
                                            />
                                        </HStack>
                                        <Box>
                                            <Text fontSize="xs" color="gray.500" mb={1}>What type of audio is this?</Text>
                                            <HStack spacing={2} flexWrap="wrap">
                                                {AUDIO_TYPES.map(({ id, label, icon }) => (
                                                    <Button
                                                        key={id}
                                                        size="xs"
                                                        variant={audioType === id ? 'solid' : 'outline'}
                                                        colorScheme={audioType === id ? 'blue' : 'gray'}
                                                        onClick={() => handleSelectAudioType(id)}
                                                        borderRadius="full"
                                                    >
                                                        {icon} {label}
                                                    </Button>
                                                ))}
                                            </HStack>
                                        </Box>
                                    </Box>
                                )}
                            </VStack>
                        )}

                        {/* Hashtag Section */}
                        <Box
                            border="1px solid"
                            borderColor="border"
                            borderRadius="10px"
                            bg="background"
                        >
                            {/* Hashtag Input */}
                            <Input
                                placeholder="Enter hashtags (space or comma to add)"
                                value={hashtagInput}
                                onChange={handleHashtagChange}
                                onKeyDown={handleHashtagKeyDown}
                                onBlur={commitPendingHashtag}
                                size="sm"
                                border="none"
                                borderRadius="10px"
                                px={4}
                                py={2}
                                bg="background"
                                color="text"
                                _focus={{ boxShadow: 'none', borderColor: 'primary' }}
                                _placeholder={{ color: 'gray.500' }}
                            />
                            
                            {/* Display Hashtags as Tags */}
                            {hashtags.length > 0 && (
                                <Wrap p={3} spacing={2} borderTop="1px solid" borderColor="border">
                                    {hashtags.map((tag, index) => (
                                        <WrapItem key={index}>
                                            <Tag
                                                size="sm"
                                                borderRadius="10px"
                                                variant="subtle"
                                                bg="muted"
                                                color="text"
                                            >
                                                <TagLabel>{tag}</TagLabel>
                                                <TagCloseButton onClick={() => removeHashtag(index)} />
                                            </Tag>
                                        </WrapItem>
                                    ))}
                                </Wrap>
                            )}
                        </Box>
                        
                        {/* Beneficiaries Input */}
                        <BeneficiariesInput
                            beneficiaries={beneficiaries}
                            setBeneficiaries={setBeneficiaries}
                            lockedAccounts={lockedAccounts}
                        />
                        
                        {/* Submit Buttons */}
                        <Flex justify="flex-end" gap={2}>
                            {onSchedule && (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    color="primary"
                                    onClick={onSchedule}
                                    isDisabled={isSubmitting || whisperState !== 'idle' || !title.trim() || !markdown.trim()}
                                    title="Publish this post later"
                                >
                                    Schedule
                                </Button>
                            )}
                            <Button
                                size="sm"
                                variant="outline"
                                borderColor="primary"
                                color="primary"
                                _hover={{ bg: 'muted' }}
                                onClick={onSubmit}
                                isLoading={isSubmitting}
                                loadingText="Publishing..."
                                // Publishing mid-dictation would drop the last piece.
                                isDisabled={isSubmitting || whisperState !== 'idle' || !title.trim() || !markdown.trim()}
                                title={whisperState !== 'idle' ? 'Wait for Whisper to finish' : undefined}
                            >
                                Publish Post
                            </Button>
                        </Flex>
                    </Box>
                )}

                {/* Preview Panel */}
                {(viewMode === 'preview' || viewMode === 'split') && (
                    <Box
                        flex={viewMode === 'split' ? 1 : 'auto'}
                        h="100%"
                        border="1px solid"
                        borderColor="border"
                        borderRadius="10px"
                        display="flex"
                        flexDirection="column"
                        bg="background"
                        overflow="hidden"
                    >
                        <Box 
                            bg="muted" 
                            px={3} 
                            py={2} 
                            borderBottom="1px solid" 
                            borderColor="border"
                            fontSize={title ? "lg" : "sm"}
                            fontWeight={title ? "bold" : "medium"}
                            color="text"
                        >
                            {title || "Preview"}
                        </Box>
                        <Box 
                            flex={1}
                            p={4}
                            overflowY="auto"
                            color="text"
                        >
                            {markdown ? (
                                <PreviewContent markdown={markdown} emojiOwner={user || undefined} />
                            ) : (
                                <Box color="gray.500" fontStyle="italic">
                                    Your preview will appear here...
                                </Box>
                            )}
                        </Box>
                    </Box>
                )}
            </Flex>
            
            {/* Audio Recorder Modal */}
            {user && (
                <AudioRecorder
                    isOpen={isAudioRecorderOpen}
                    onClose={() => setAudioRecorderOpen(false)}
                    onAudioRecorded={handleAudioRecorded}
                    username={user}
                    maxDuration={Infinity}
                />
            )}

            {/* Giphy Selector Modal */}
            <Modal isOpen={isGiphyModalOpen} onClose={() => setGiphyModalOpen(false)} size="lg">
                <ModalOverlay />
                <ModalContent>
                    <ModalHeader>Add GIF</ModalHeader>
                    <ModalCloseButton />
                    <ModalBody pb={4}>
                        <GiphySelector
                            apiKey={process.env.NEXT_PUBLIC_GIPHY_API_KEY || 'qXGQXTPKyNJByTFZpW7Kb0tEFeB90faV'}
                            onSelect={(gif, e) => {
                                e.preventDefault();
                                const gifMarkdown = `![${gif.title || 'GIF'}](${gif.images.original.url})`;
                                const textarea = textareaRef.current;
                                if (textarea) {
                                    const start = textarea.selectionStart;
                                    const end = textarea.selectionEnd;
                                    const newText = markdown.substring(0, start) + gifMarkdown + markdown.substring(end);
                                    setMarkdown(newText);
                                    
                                    // Restore cursor position
                                    setTimeout(() => {
                                        textarea.focus();
                                        textarea.setSelectionRange(start + gifMarkdown.length, start + gifMarkdown.length);
                                    }, 0);
                                } else {
                                    setMarkdown(markdown + (markdown ? '\n\n' : '') + gifMarkdown);
                                }
                                setGiphyModalOpen(false);
                            }}
                        />
                    </ModalBody>
                </ModalContent>
            </Modal>
        </Box>
    );
};

export default Editor;
