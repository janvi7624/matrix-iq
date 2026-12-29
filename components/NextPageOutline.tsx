import { SkeletonDetail, SkeletonPage } from './ui/Skeleton';

/** The placeholder shown over the page being left. The class hides that page (sidebar.module.css). */
export default function NextPageOutline({ isRecord, className }: { isRecord: boolean; className: string }) {
  return <div className={className}>{isRecord ? <SkeletonDetail /> : <SkeletonPage columns={6} rows={8} />}</div>;
}
