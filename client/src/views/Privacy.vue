<template>
	<section class="legal-page">
		<PageHeader :title="$t('privacy.title')" />
		<!-- I18n: don't localize this file.  -->
		<article class="legal-card">
			<p>This site uses cookies. They are required strictly for functionality only.</p>

			<p>
				Your IP is logged in OpenTogetherTube's logs when you create a room to help combat
				abuse. It is also recorded for a short period of time for rate limiting. Chats are
				not recorded or logged at all. What you search for in the "add video" search box is
				logged, but never associated with your OTT account or session.
			</p>

			<p>
				General site usage, like creating a room, adding videos, etc., are logged to monitor
				and debug performance. Logs are not kept for more than a week. Logged events are not
				associated with your account or session.
			</p>

			<p>
				Metrics are collected from the server to monitor OpenTogetherTube's status. User
				session data and accounts is never collected as a part of these metrics.
			</p>

			<p>
				If you have registered an account, your email is only used for account recovery, or
				to contact you in case it is necessary to resolve a bug, or follow up on site
				feedback. An email is not required if you log in with Discord. Your email, owned
				rooms, or other account information is your private information, and as such will
				never be distributed or sold to third parties.
			</p>

			<p>
				OpenTogetherTube is GDPR compliant because of how little information is collected.
				If you want your account data, please contact me at
				<a href="mailto:carson.mcmanus1+ott-support@gmail.com">
					carson.mcmanus1+ott-support@gmail.com
				</a>
			</p>

			<p>
				This site uses the Youtube Data API, and its usage must comply with the
				<a
					href="https://developers.google.com/youtube/terms/api-services-terms-of-service"
					target="_blank"
					rel="noopener noreferrer"
				>
					YouTube API Terms of Service</a
				>. No personally identifiable information is sent to Youtube. Watching Youtube
				videos requires you to agree to the
				<a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer"
					>Youtube Terms of Service</a
				>, and
				<a
					href="https://policies.google.com/privacy"
					target="_blank"
					rel="noopener noreferrer"
					>Google's privacy policy</a
				>. Your YouTube account is not accessed by OpenTogetherTube, unless you request a
				video that you uploaded. The only data that is used by OpenTogetherTube is publicly
				available information, which includes: video id, video title, video description,
				video thumbnail, and video duration. This information is cached for up to 30 days.
			</p>

			<h2>Contact Info</h2>

			<p>
				Email:
				<a href="mailto:carson.mcmanus1+ott-support@gmail.com">
					carson.mcmanus1+ott-support@gmail.com
				</a>
			</p>
		</article>
	</section>
</template>

<script lang="ts" setup>
import PageHeader from "@/components/PageHeader.vue";
</script>

<style lang="scss" scoped>
.legal-page {
	width: min(100%, 54rem);
	margin-inline: auto;
	padding: clamp(1.5rem, 4vw, 3rem) clamp(1rem, 3vw, 1.5rem) 3rem;
}

.legal-card {
	padding: 1.5rem;
	border: 1px solid var(--line);
	border-radius: 0.75rem;
	background: var(--card);

	h2 {
		margin: 1.75rem 0 0.75rem;
		font-size: 1.2rem;
		color: var(--foreground);
	}

	p {
		margin: 0.85rem 0;
		color: var(--muted-foreground);
		line-height: 1.75;
	}

	a {
		color: var(--signal);
		text-decoration: underline;
		text-underline-offset: 3px;
	}
}
</style>
