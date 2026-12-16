import { Box, Button, Flex, Slider, SliderTrack, SliderFilledTrack, SliderThumb, useToast } from '@chakra-ui/react';
import { memo, useEffect, useState } from 'react';
import { FaHeart, FaRegHeart } from 'react-icons/fa';
import { useRememberedVoteWeight } from '@/hooks/useRememberedVoteWeight';
import VotersModal from '@/components/shared/VotersModal';

interface VoteControlsProps {
    initialVoted: boolean;
    initialVoteCount: number;
    onVote: (weight: number) => Promise<any>;
    onVoteOptimistic?: (weight: number) => void;
    onVoteRollback?: () => void;
    /** When both are provided, tapping the vote count opens a voters list modal. */
    author?: string;
    permlink?: string;
}

const VoteControls = memo(({ initialVoted, initialVoteCount, onVote, onVoteOptimistic, onVoteRollback, author, permlink }: VoteControlsProps) => {
    const [voted, setVoted] = useState(initialVoted);
    const [voteCount, setVoteCount] = useState(initialVoteCount);
    const [showSlider, setShowSlider] = useState(false);
    const [showVotersModal, setShowVotersModal] = useState(false);
    const { weight: sliderValue, setWeight: setSliderValue, rememberWeight } = useRememberedVoteWeight(5);
    const [isVoting, setIsVoting] = useState(false);
    const toast = useToast();

    // A card can start without the vote list (a server-rendered or route
    // page carries only the count) and get it later from the viewport
    // reconcile. Take that in, so the heart shows the viewer's own vote and
    // a second tap is not counted as a new vote. Never while a vote is in
    // flight, and never below the local count: a vote the chain has not
    // indexed yet must not be undone by older data.
    useEffect(() => {
        if (isVoting) return;
        if (initialVoted) setVoted(true);
        setVoteCount(prev => Math.max(prev, initialVoteCount));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialVoted, initialVoteCount]);

    async function handleVote() {
        // Optimistic update
        const wasVoted = voted;
        const previousCount = voteCount;
        
        setVoted(true);
        if (!wasVoted) {
            setVoteCount(prev => prev + 1);
            onVoteOptimistic?.(sliderValue);
        }
        setIsVoting(true);

        try {
            const result = await onVote(sliderValue);

            if (!result.success) {
                setVoted(wasVoted);
                setVoteCount(previousCount);
                onVoteRollback?.();
                toast({
                    title: 'Vote Failed',
                    description: 'Failed to vote. Please try again.',
                    status: 'error',
                    duration: 3000,
                });
            } else {
                setShowSlider(false);
                rememberWeight(sliderValue);
            }
        } catch (error) {
            setVoted(wasVoted);
            setVoteCount(previousCount);
            onVoteRollback?.();
            toast({
                title: 'Vote Failed',
                description: 'An error occurred. Please try again.',
                status: 'error',
                duration: 3000,
            });
        } finally {
            setIsVoting(false);
        }
    }

    function toggleSlider() {
        setShowSlider(!showSlider);
    }

    if (showSlider) {
        return (
            <Flex alignItems="center" width="100%" flexBasis="100%">
                <Box width="100%" mr={2}>
                    <Slider
                        aria-label="slider-ex-1"
                        min={0}
                        max={100}
                        value={sliderValue}
                        onChange={(val) => setSliderValue(val)}
                    >
                        <SliderTrack>
                            <SliderFilledTrack />
                        </SliderTrack>
                        <SliderThumb />
                    </Slider>
                </Box>
                <Button size="xs" onClick={handleVote} isLoading={isVoting}>
                    &nbsp;&nbsp;&nbsp;Vote {sliderValue} %&nbsp;&nbsp;&nbsp;
                </Button>
                <Button size="xs" onClick={toggleSlider} ml={2}>X</Button>
            </Flex>
        );
    }

    const canOpenVoters = Boolean(author && permlink && voteCount > 0);

    return (
        <>
            <div className="snap-vote-row">
                <button type="button" className="snap-vote-btn" onClick={toggleSlider} aria-label="Vote">
                    {voted
                        ? <FaHeart className="snap-vote-heart is-voted" aria-hidden />
                        : <FaRegHeart className="snap-vote-heart" aria-hidden />}
                </button>
                <button
                    type="button"
                    className="snap-vote-btn is-count"
                    disabled={!canOpenVoters}
                    onClick={() => setShowVotersModal(true)}
                >
                    {voteCount}
                </button>
            </div>
            {showVotersModal && author && permlink && (
                <VotersModal
                    isOpen={showVotersModal}
                    onClose={() => setShowVotersModal(false)}
                    author={author}
                    permlink={permlink}
                />
            )}
        </>
    );
});

VoteControls.displayName = 'VoteControls';

export default VoteControls;
