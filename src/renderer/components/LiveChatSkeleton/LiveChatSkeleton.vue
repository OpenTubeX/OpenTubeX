<template>
  <div
    class="liveChatSkeleton"
    aria-hidden="true"
  >
    <div
      v-for="index in 24"
      :key="index"
      class="liveChatSkeletonMessage"
    >
      <div class="liveChatSkeletonAvatar ft-shimmer" />
      <div class="liveChatSkeletonContent">
        <div class="liveChatSkeletonAuthor ft-shimmer" />
        <div class="liveChatSkeletonText ft-shimmer" />
      </div>
    </div>
  </div>
</template>

<style scoped src="./LiveChatSkeleton.css" />
