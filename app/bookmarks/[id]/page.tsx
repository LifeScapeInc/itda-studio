import { BookmarksWorkspace } from "@/components/bookmarks/bookmarks-workspace";
export default async function BookmarkDetailPage({ params }: { params: Promise<{ id: string }> }) {
 const { id } = await params;
 // Route params keep percent-encoding (e.g. "bookmark%3A<asset>"); match the store's decoded ids.
 let detailId = id;
 try { detailId = decodeURIComponent(id); } catch { /* malformed escape: keep raw id */ }
 return <BookmarksWorkspace detailId={detailId} />;
}
