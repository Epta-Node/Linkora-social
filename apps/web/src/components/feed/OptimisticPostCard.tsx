"use client";

import { useState } from "react";
import { PostCard, type Post } from "@/components/PostCard";
import { TipModal } from "@/components/TipModal";
import { useDeletePostMutation } from "@/hooks/useDeletePostMutation";
import { useLikeMutation } from "@/hooks/useLikeMutation";

interface OptimisticPostCardProps {
  post: Post;
  /** Connected wallet address; required to show the delete affordance. */
  currentUser?: string | null;
  /** Hide the post immediately while the delete request is in flight. */
  onOptimisticDelete?: (postId: string | number) => void;
  /** Put the post back when the delete fails. */
  onDeleteFailed?: (postId: string | number) => void;
  /** Load the card's hero image eagerly when it sits above the fold. */
  priority?: boolean;
  "data-testid"?: string;
}

/**
 * A feed post with optimistic actions.
 *
 * - Like: the heart and counter flip immediately; a failure rolls both back
 *   and shows a toast.
 * - Delete (author only): the post is hidden immediately; a failure restores
 *   it and shows a toast.
 * - Tip: opens the TipModal with amount validation and confirmation step
 *   before signing (#2050).
 *
 * The paginated feed owns its own list, so it receives callbacks for the
 * optimistic hide/restore instead of relying on the query cache.
 */
export function OptimisticPostCard({
  post,
  currentUser,
  onOptimisticDelete,
  onDeleteFailed,
  priority,
  "data-testid": dataTestId,
}: OptimisticPostCardProps) {
  const like = useLikeMutation({
    postId: post.id,
    user: currentUser,
    initialLikeCount: Number(post.like_count ?? 0),
  });

  const remove = useDeletePostMutation({
    onOptimisticRemove: onOptimisticDelete,
    onRestore: onDeleteFailed,
  });

  const [tipModalOpen, setTipModalOpen] = useState(false);

  const canDelete = Boolean(currentUser) && currentUser === post.author;

  // Derive a display name for the author: short truncation for the tip modal.
  const authorName =
    post.author && post.author.length > 10
      ? `${post.author.slice(0, 4)}…${post.author.slice(-4)}`
      : (post.author ?? "unknown");

  return (
    <>
      <PostCard
        data-testid={dataTestId}
        post={{ ...post, like_count: like.likeCount }}
        priority={priority}
        isLiked={like.liked}
        onLike={() => {
          void like.like();
        }}
        onTip={() => setTipModalOpen(true)}
        onDelete={canDelete ? () => remove.deletePost(post.id) : undefined}
        isDeleting={remove.isPending && String(remove.pendingPostId) === String(post.id)}
      />

      {tipModalOpen && (
        <TipModal
          postId={typeof post.id === "number" ? post.id : Number(post.id)}
          authorName={authorName}
          onClose={() => setTipModalOpen(false)}
        />
      )}
    </>
  );
}
