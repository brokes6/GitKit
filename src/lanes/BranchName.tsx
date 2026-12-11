/** Let the directory give up space first, keeping the distinguishing suffix readable. */
export function BranchName({ name, className = "" }: { name: string; className?: string }) {
  const directory = name.slice(0, Math.max(0, name.lastIndexOf("/")));
  const leaf = name.slice(directory.length);
  const tail = Array.from(leaf).slice(-18).join("");
  return <span className={`lk-branch-name ${className}`.trimEnd()} dir="ltr">
    <span className="lk-branch-prefix"><span className="lk-branch-directory">{directory}</span>{leaf.slice(0, leaf.length - tail.length)}</span>
    <span className="lk-branch-leaf"><bdi>{tail}</bdi></span>
  </span>;
}
