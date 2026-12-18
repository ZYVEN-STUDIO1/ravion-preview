
async function generatePreview(){
 const input=document.getElementById("projectLink");
 const btn=document.getElementById("generateBtn");
 const status=document.getElementById("status");
 const text=document.getElementById("btnText");
 const area=document.querySelector(".video-area");
 const footer=document.querySelector(".video-footer");
 const url=input.value.trim();

 if(!url){
  status.textContent="Masukkan link project dahulu.";
  return;
 }

 btn.disabled=true;
 text.textContent="Extracting...";
 status.textContent="Connecting to RAVION...";

 area.innerHTML="<p>READING PROJECT DATA...</p>";

 try{
  const response=await fetch("/api/preview",{
   method:"POST",
   headers:{"Content-Type":"application/json"},
   body:JSON.stringify({url})
  });

  const data=await response.json();
  if(!response.ok) throw new Error(data.message);

  const p=data.project;

  status.textContent="Project metadata extracted successfully.";

  area.innerHTML="";
  if(p.thumbnail){
   const img=document.createElement("img");
   img.src=p.thumbnail;
   img.alt="Project thumbnail";
   img.style.cssText="width:100%;height:100%;object-fit:contain";
   area.appendChild(img);
  }else{
   area.innerHTML="<p>PROJECT METADATA FOUND<br>VIDEO NOT AVAILABLE</p>";
  }

  const title=document.createElement("p");
  title.textContent=p.title || "Alight Motion Project";
  title.style.cssText="color:#ddd;margin-top:12px";
  area.appendChild(title);

  footer.children[0].textContent="METADATA EXTRACTED";
  footer.children[1].textContent="MP4 PENDING";

  text.textContent="Extraction Complete";

 }catch(error){
  status.textContent="Extraction failed: "+error.message;
  area.innerHTML="<p>UNABLE TO EXTRACT PROJECT</p>";
  text.textContent="Try Again";
 }finally{
  btn.disabled=false;
 }
}
