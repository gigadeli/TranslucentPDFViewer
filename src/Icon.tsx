const paths: Record<string, string> = {
  opacity: "M12 3a9 9 0 1 0 0 18V3z M12 3a9 9 0 0 1 0 18",
  minus: "M6 12h12",
  plus: "M12 6v12 M6 12h12",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  erase: "M5 4h14v16H5z M9 9h6 M9 13h6 M9 17h3 M3 3l18 18",
  pin: "M9 4h6l-1 6 3 3H7l3-3z M12 13v7",
  through: "M5 3l6 16 2.5-6.5L20 10z M13.5 12.5L19 18",
  min: "M6 12h12",
  close: "M6 6l12 12 M18 6L6 18",
  invert: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 3v18 M12 7h4 M12 11h6 M12 15h5",
  note: "M5 4h14v11l-5 5H5z M14 20v-5h5",
  edit: "M4 20h4L19 9l-4-4L4 16z M13 7l4 4",
  file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M12 11v6 M9 14l3 3 3-3",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
