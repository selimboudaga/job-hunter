/** Soft blurred pastel shapes behind the whole app (fixed, decorative, mostly at the top of the viewport). */
export function Backdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute -top-48 left-[8%] h-[34rem] w-[42rem] rounded-full bg-indigo-300/30 blur-3xl" />
      <div className="absolute -top-40 right-[-6rem] h-[30rem] w-[36rem] rounded-full bg-sky-200/45 blur-3xl" />
      <div className="absolute top-24 left-[42%] h-[22rem] w-[30rem] rounded-full bg-violet-200/30 blur-3xl" />
    </div>
  );
}
