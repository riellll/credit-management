import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
    // const formData = new FormData();
    // formData.append("file", e.target.files[0]);

    // if (!file) {
    //   alert("Please select a file");
    //   return;
    // }
    // try {
    //       const result = await sendData(`/api/pdf_extraction`, file);
    //       console.log(result);
    //     } catch (err) {
    //       alert("Upload failed");
    //     }