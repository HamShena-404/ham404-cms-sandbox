import { mkdir, readFile, writeFile } from "node:fs/promises";
const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const folder=new URL("./public/fonts/",import.meta.url);
await mkdir(folder,{recursive:true});
for(const name of ["MakinasFlat","VaporPixel"]){
  const match=source.match(new RegExp(`font-family:\\s*${name};\\s*src:\\s*url\\(data:font/otf;base64,([A-Za-z0-9+/=]+)`));
  if(!match)throw new Error("Missing font: "+name);
  await writeFile(new URL(name+".otf",folder),Buffer.from(match[1],"base64"));
}
