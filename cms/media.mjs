import {HttpError} from "./model.mjs";
import {hash,limitedBody} from "./security.mjs";
const kinds={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"};

export function imageInfo(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const word=(offset,count)=>String.fromCharCode(...bytes.subarray(offset,offset+count));
  let mime,w,h;
  if(bytes.length>=45&&view.getBigUint64(0)===0x89504e470d0a1a0an&&view.getUint32(8)===13&&word(12,4)==="IHDR") {
    w=view.getUint32(16);h=view.getUint32(20);
    let data=false;
    for(let p=8;p+12<=bytes.length;) {
      const length=view.getUint32(p), type=word(p+4,4);
      p+=length+12;
      if(p>bytes.length) break;
      if(type==="IDAT"&&length) data=true;
      if(type==="IEND"&&length===0&&p===bytes.length&&data){mime="image/png";break;}
    }
  } else if(bytes.length>=32&&word(0,4)==="RIFF"&&word(8,4)==="WEBP"&&view.getUint32(4,true)+8===bytes.length) {
    let data=false;
    for(let p=12;p+8<=bytes.length;){
      const type=word(p,4),length=view.getUint32(p+4,true),o=p+8;
      p=o+length+(length%2);
      if(p>bytes.length) break;
      if(type==="VP8X"&&length===10&&(bytes[o]&2)){data=false;break;}
      if(type==="VP8L"&&length>5&&bytes[o]===47){
        const bits=view.getUint32(o+1,true); w=(bits&16383)+1;h=((bits>>>14)&16383)+1;data=true;
      }
      if(type==="VP8 "&&length>10&&word(o+3,3)==="\x9d\x01\x2a"){
        w=view.getUint16(o+6,true)&16383;h=view.getUint16(o+8,true)&16383;data=true;
      }
    }
    if(data)mime="image/webp";
  } else if(bytes.length>=24&&view.getUint16(0)===0xffd8&&view.getUint16(bytes.length-2)===0xffd9){
    for(let p=2;p+9<bytes.length&&bytes[p]===255;) {
      const marker=bytes[p+1],size=view.getUint16(p+2);
      if(size<2||p+2+size>bytes.length)break;
      if([0xc0,0xc1,0xc2].includes(marker)&&size>=8){h=view.getUint16(p+5);w=view.getUint16(p+7);}
      if(marker===0xda&&w&&h){mime="image/jpeg";break;}
      p+=2+size;
    }
  }
  if(!mime||!w||!h||w>8192||h>8192||w*h>24000000) throw new HttpError(415,"JPEG・PNG・WebP の有効な画像を指定してください。");
  return {mime,extension:kinds[mime],width:w,height:h};
}
export async function upload(request,bucket) {
  const bytes=await limitedBody(request,4*1024*1024);
  const info=imageInfo(bytes);
  if(request.headers.get("Content-Type")!==info.mime) throw new HttpError(415,"画像の形式が一致しません。");
  const key="draft-media/"+await hash(bytes)+"."+info.extension;
  await bucket.put(key,bytes,{httpMetadata:{contentType:info.mime}});
  return {key,...info};
}
