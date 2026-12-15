'use client';
import type { ReactNode } from 'react';
import NextLink from 'next/link';
import { Box, Heading, Link, ListItem, Text, UnorderedList, VStack } from '@chakra-ui/react';

// Bump this whenever the policy text changes.
const LAST_UPDATED = 'December 14, 2026';

const DISCORD_URL = 'https://discord.gg/CgJP7t7nWy';

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} color="accent" isExternal>
      {children}
    </Link>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box as="section">
      <Heading as="h2" size="md" color="text" mb={3}>
        {title}
      </Heading>
      <VStack align="stretch" spacing={3} color="text" fontSize="sm" lineHeight="tall">
        {children}
      </VStack>
    </Box>
  );
}

function Bullets({ children }: { children: ReactNode }) {
  return (
    <UnorderedList spacing={2} pl={1}>
      {children}
    </UnorderedList>
  );
}

export default function PrivacyPage() {
  return (
    <Box maxW="720px" mx="auto" px={{ base: 4, md: 8 }} py={10}>
      <Heading as="h1" size="lg" fontWeight="bold" color="text" mb={1}>
        Privacy policy
      </Heading>
      <Text color="overlay.500" fontSize="sm" mb={8}>
        Last updated {LAST_UPDATED}
      </Text>

      <Box
        bg="surface"
        borderRadius="16px"
        border="1px solid"
        borderColor="surfaceBorder"
        backdropFilter="blur(18px)"
        px={{ base: 5, md: 8 }}
        py={8}
      >
        <VStack align="stretch" spacing={8}>
          <Section title="The short version">
            <Bullets>
              <ListItem>
                Snapie is a front end for the Hive blockchain. What you post, vote, follow or
                transfer on Hive is <strong>public and permanent</strong>. Neither we nor anyone
                else can delete it.
              </ListItem>
              <ListItem>
                We run no ads, no analytics and no tracking pixels, and we don&apos;t sell or
                share your data for marketing.
              </ListItem>
              <ListItem>
                A few features keep data on our own servers: chat, push notifications, your
                interests and filters, points and games. They&apos;re described below.
              </ListItem>
              <ListItem>
                Some features send data to other services, such as image hosting, voice
                dictation and translation. Each one is listed below.
              </ListItem>
            </Bullets>
          </Section>

          <Section title="Who runs Snapie">
            <Text>
              Snapie is built and run by{' '}
              <Ext href="https://www.mantequilla-soft.com/">Mantequilla-Soft</Ext>. The code is
              open source at{' '}
              <Ext href="https://github.com/Mantequilla-Soft/snapie-io">
                github.com/Mantequilla-Soft/snapie-io
              </Ext>
              , so you can check exactly what the app does.
            </Text>
          </Section>

          <Section title="What is public on Hive">
            <Text>
              Everything you do through Snapie that ends up on the Hive blockchain is public:
              snaps, posts, replies, votes, follows and mutes, profile details, community
              subscriptions, and transfers of HIVE, HBD or tokens (memos too, unless you encrypt
              them). Anyone can read it through any Hive app or API. Editing a post adds a new
              version, but the old one stays in the chain&apos;s history. Nobody can erase a
              Hive record, including us.
            </Text>
          </Section>

          <Section title="Signing in">
            <Bullets>
              <ListItem>
                <strong>With your own Hive keys</strong> (Hive Keychain, HiveAuth, HiveSigner or
                a similar wallet): your keys stay in your wallet. Snapie only asks it to sign
                things and never sees your keys. To remember who&apos;s signed in, your browser
                stores your username and wallet choice.
              </ListItem>
              <ListItem>
                <strong>With Quick Join (Google or email)</strong>: our Snapie Auth service
                creates a Hive account for you and <strong>holds its keys on your behalf</strong>
                , so it can sign your posts and votes. It stores your sign-in email (or Google
                account identity) and the keys of the Hive account linked to it. You can export
                your keys at any time and take full control of the account. A session cookie
                (<code>snapieauth_session</code>) keeps you signed in.
              </ListItem>
              <ListItem>
                To use chat and a few other features, Snapie also stores a short-lived session
                token in your browser. It proves you signed in with your Hive account.
              </ListItem>
            </Bullets>
          </Section>

          <Section title="What we store on our servers">
            <Bullets>
              <ListItem>
                <strong>Chat.</strong> Channel and direct messages, who sent them and when, and
                replies, mentions and edits. Messages are <strong>not end-to-end encrypted</strong>,
                so the people who run Snapie can technically read them. We also keep your chat
                settings: channels joined, people muted or blocked, read and typing status, and
                when you were last seen.
              </ListItem>
              <ListItem>
                <strong>Push notifications.</strong> If you turn them on, we store your
                device&apos;s notification token so we can send you chat alerts.
              </ListItem>
              <ListItem>
                <strong>Your preferences.</strong> The interests you choose and your content
                filters.
              </ListItem>
              <ListItem>
                <strong>Points, badges and games.</strong> Your points balance and history,
                purchases and spins, mood badges, and game scores.
              </ListItem>
              <ListItem>
                <strong>Abuse protection.</strong> To rate-limit some features (feedback,
                translation, sign-in), we use your IP address and username. These counters live
                only in the server&apos;s memory, never in a database or log. A counter can stay
                there after its limit resets, until a later request clears it or the server
                restarts.
              </ListItem>
            </Bullets>
          </Section>

          <Section title="Services that handle your data">
            <Text>Using these features sends data to the services named:</Text>
            <Bullets>
              <ListItem>
                <strong>Hive API nodes</strong> (such as api.hive.blog and other public nodes):
                your browser reads the chain from them and sends them your signed transactions.
              </ListItem>
              <ListItem>
                <strong>Image uploads</strong> go to <code>images.hive.blog</code> or{' '}
                <code>images.3speak.tv</code>. After upload, the images are public.
              </ListItem>
              <ListItem>
                <strong>Video and audio</strong> are uploaded to and played from 3Speak (
                <code>3speak.tv</code>). After upload, they are public.
              </ListItem>
              <ListItem>
                <strong>Voice dictation</strong> sends your recording from your browser to
                3Speak&apos;s Whisper service (<code>whisper.3speak.tv</code>), which turns it
                into text. The service keeps your audio only while it transcribes it. It stores no
                audio or transcripts, and it logs only the recording&apos;s length, how long it
                took, and the language detected. When it is very busy, some recordings are sent
                to <Ext href="https://groq.com/privacy-policy/">Groq</Ext>&apos;s hosted Whisper
                instead, and Groq returns the text.
              </ListItem>
              <ListItem>
                <strong>Translation</strong>: when you translate a post, its text goes to a
                LibreTranslate server.
              </ListItem>
              <ListItem>
                <strong>GIFs</strong>: searching for a GIF sends your search terms from your
                browser to <Ext href="https://support.giphy.com/hc/en-us/articles/360032872931">GIPHY</Ext>.
              </ListItem>
              <ListItem>
                <strong>Push notifications</strong> are delivered through Google&apos;s Firebase
                Cloud Messaging, which receives your device token and the notification.
              </ListItem>
              <ListItem>
                <strong>Chat alerts on 3Speak.</strong> When you get a chat message, we may tell
                3Speak who sent it, who it&apos;s for and when, so 3Speak can notify you if you
                turned that on there. This never includes the message text.
              </ListItem>
              <ListItem>
                <strong>OpenPods</strong> (live audio rooms) run on 3Speak&apos;s hangout
                service. Your voice and username go to everyone in the room through that service.
              </ListItem>
              <ListItem>
                <strong>Content filtering</strong>: we fetch 3Speak&apos;s shared list of muted
                accounts and use it to hide spam and abuse. This sends nothing about you.
              </ListItem>
              <ListItem>
                <strong>Embedded media</strong>: posts can embed content from YouTube, X, Instagram
                and other sites. When an embed loads, your browser connects to that site, and its
                own privacy policy applies.
              </ListItem>
            </Bullets>
          </Section>

          <Section title="Feedback">
            <Text>
              When you send feedback in Snapie, it becomes a <strong>public</strong> issue on
              GitHub. Along with your message, the issue shows the address of the page you were on
              when you sent it, your Hive username if you are signed in, your browser and device
              type, and any screenshot you attach. These are added automatically. Leave out
              anything you don&apos;t want public.
            </Text>
          </Section>

          <Section title="Stored in your browser">
            <Text>
              Snapie uses your browser&apos;s local storage to remember who&apos;s signed in,
              drafts, display and chat settings, mutes, game high scores and cached data, so
              pages load faster. This stays on your device. Clearing your site data removes it
              and signs you out. Snapie sets two cookies: the Snapie Auth session cookie described
              above, and <code>hive_username</code>, which holds your Hive username for 30 days
              after you sign in and is removed when you log out.
            </Text>
          </Section>

          <Section title="Your choices">
            <Bullets>
              <ListItem>
                You can delete a snap or reply from a Hive app that supports it, as long as it has
                no replies and no payout yet. Most apps then hide it, but the original stays in
                the chain&apos;s history.
              </ListItem>
              <ListItem>
                If you joined with Google or email, export your keys at any time to take full
                control of your Hive account.
              </ListItem>
              <ListItem>
                Turn off push notifications in your browser or device settings at any time.
              </ListItem>
              <ListItem>
                To see or delete what we store about you (chat, preferences, points or your Snapie
                Auth account), ask us on <Ext href={DISCORD_URL}>Discord</Ext>. We can&apos;t
                remove anything from the Hive blockchain.
              </ListItem>
            </Bullets>
          </Section>

          <Section title="Changes">
            <Text>
              If this policy changes, we&apos;ll update the date at the top. Every past version
              is in the{' '}
              <Ext href="https://github.com/Mantequilla-Soft/snapie-io/commits/main/app/privacy/page.tsx">
                page&apos;s history on GitHub
              </Ext>
              . Questions? Ask on <Ext href={DISCORD_URL}>Discord</Ext>, or read{' '}
              <Link as={NextLink} href="/changelog" color="accent">
                what&apos;s new
              </Link>
              .
            </Text>
          </Section>
        </VStack>
      </Box>
    </Box>
  );
}
