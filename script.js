
async function generatePreview(){
 const input=document.getElementById("projectLink");
 const btn=document.getElementById("generateBtn");
 const status=document.getElementById("status");
 const text=document.getElementById("btnText");
 const url=input.value.trim();

 if(!url){
  status.textContent="Please enter a project link.";
  return;
 }

 btn.disabled=true;
 text.textContent="Checking link...";
 status.textContent="Connecting to RAVION server...";

 try{
  const response=await fetch("/api/preview",{
   method:"POST",
   headers:{"Content-Type":"application/json"},
   body:JSON.stringify({url})
  });

  const data=await response.json();

  if(!response.ok) throw new Error(data.message);

  status.textContent="Link verified. Extractor integration pending.";
  text.textContent="Link Verified";

 }catch(error){
  status.textContent="Error: "+error.message;
  text.textContent="Try Again";
 }finally{
  btn.disabled=false;
 }
}
