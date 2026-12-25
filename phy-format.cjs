const fs=require('fs'), file='public/questions/phy211.json';
const raw=require('child_process').execFileSync('git',['show','HEAD:'+file],{encoding:'utf8'});
const fixes={
"A reference frame is inertial when:":"Which statement describes an inertial reference frame?",
"A photon of frequency f has what energy?":"What is the energy of a photon with frequency f?",
"What is the stopping potential Vs related to the maximum photoelectron kinetic energy Kmax?":"How is the stopping potential Vₛ related to the maximum kinetic energy Kₘₐₓ of a photoelectron?",
"An electron's momentum is doubled while its Planck constant remains the same. What happens to its de Broglie wavelength?":"What happens to an electron’s de Broglie wavelength when its momentum doubles?",
"If the position uncertainty of a particle is reduced, what must happen to its momentum uncertainty?":"If a particle’s position uncertainty decreases, what happens to the minimum possible uncertainty in its momentum?",
"It must increase enough that Delta x Delta p remains at least hbar/2":"The minimum increases because Δx Δp ≥ ℏ/2",
"Since Delta x Delta p cannot be less than hbar/2, a smaller position uncertainty requires a sufficiently larger momentum uncertainty. The product can exceed, but not fall below, the bound.":"The minimum value of Δp is ℏ/(2Δx). Reducing Δx raises this minimum. The actual uncertainty can be larger.",
"For a normalized state, integral from -infinity to infinity of |Psi(x,t)|^2 dx=1. This ensures the total probability of finding the particle somewhere is one.":"Integrating |Ψ(x, t)|² over all positions gives 1. This means the probability of finding the particle somewhere is 100%.",
"If an observable operator satisfies A-hat psi=a psi, what measurement value is associated with this eigenstate?":"A system is in the state Ψ, where ÂΨ = aΨ. What value will a measurement of the observable represented by Â give?",
"An electron has kinetic energy 50 keV, comparable to its rest energy. Which momentum relation should be used to calculate its de Broglie wavelength?":"An electron has a kinetic energy of 50 keV. Which relation gives the relativistic momentum needed to calculate its de Broglie wavelength?",
"An electron's position is known to within 0.050 nm. What is the minimum uncertainty in its velocity from Delta x Delta p >= hbar/2? Use m_e=9.11 x 10^-31 kg and hbar=1.055 x 10^-34 J s.":"An electron’s position uncertainty is 0.050 nm. What is the smallest possible uncertainty in its velocity? Use Δx Δp ≥ ℏ/2, mₑ = 9.11 × 10⁻³¹ kg and ℏ = 1.055 × 10⁻³⁴ J·s.",
"An excited state has a lifetime uncertainty of 2.0 x 10^-6 s. Using Delta E Delta t >= hbar/2, what is the minimum energy uncertainty in eV? Use hbar=1.055 x 10^-34 J s and 1 eV=1.602 x 10^-19 J.":"An excited state has a lifetime uncertainty of 2.0 × 10⁻⁶ s. What is the minimum energy uncertainty in eV? Use ΔE Δt ≥ ℏ/2, ℏ = 1.055 × 10⁻³⁴ J·s and 1 eV = 1.602 × 10⁻¹⁹ J.",
"What is the frequency of the photon emitted when hydrogen falls from n=2 to n=1? Use the level energies -13.6/n^2 eV and h=4.136 x 10^-15 eV s.":"A hydrogen atom drops from n = 2 to n = 1. What is the frequency of the emitted photon? Use Eₙ = −13.6 eV/n² and h = 4.136 × 10⁻¹⁵ eV·s.",
"Delta E_min=hbar/(2 Delta t)=1.055 x 10^-34/(4.0 x 10^-6)=2.64 x 10^-29 J. Dividing by 1.602 x 10^-19 J/eV gives 1.65 x 10^-10 eV.":"The minimum energy uncertainty is ℏ/(2Δt). Dividing 1.055 × 10⁻³⁴ J·s by 4.0 × 10⁻⁶ s gives 2.64 × 10⁻²⁹ J. Dividing by 1.602 × 10⁻¹⁹ J/eV gives 1.65 × 10⁻¹⁰ eV."
};
function clean(s){
if(fixes[s])return fixes[s];
return s.replace(/lambda\(nm\)=1.227\/sqrt\(K in eV\)/g,'λ = 1.227/√K, with K in eV and λ in nm')
.replace(/Delta lambda/g,'Δλ').replace(/Delta tau/g,'Δτ').replace(/Delta /g,'Δ')
.replace(/lambda_max/g,'λₘₐₓ').replace(/lambda/g,'λ').replace(/Kmax/g,'Kₘₐₓ').replace(/Vs/g,'Vₛ')
.replace(/m_e/g,'mₑ').replace(/E_n|\bEn\b/g,'Eₙ').replace(/\brn\b/g,'rₙ')
.replace(/([LEarf])([0-3])/g,(_,a,b)=>a+'₀₁₂₃'[b])
.replace(/gamma/g,'γ').replace(/phi\b/g,'φ').replace(/sigma/g,'σ').replace(/theta/g,'θ')
.replace(/hbar/g,'ℏ').replace(/([24]) ?pi\b/g,'$1π')
.replace(/H-hat/g,'Ĥ').replace(/A-hat/g,'Â').replace(/([ĤÂ]) squared/g,'$1²')
.replace(/Psi/g,'Ψ').replace(/partial Ψ\/partial t/g,'∂Ψ/∂t').replace(/Ψ\(x,t\)/g,'Ψ(x, t)')
.replace(/([Kxtuyzλ])'/g,'$1′').replace(/sqrt/g,'√')
.replace(/\^(-?\d+)/g,(_,n)=>[...n].map(c=>'⁰¹²³⁴⁵⁶⁷⁸⁹⁻'['0123456789-'.indexOf(c)]).join(''))
.replace(/ x 10/g,' × 10').replace(/eV nm/g,'eV·nm').replace(/m K\b/g,'m·K').replace(/\*/g,' × ')
.replace(/>=/g,'≥').replace(/<=/g,'≤').replace(/ *([+=≥≤]) */g,' $1 ')
.replace(/([xvtγ′fφcλ2₃16])-(?=[v10φfucλE23])/g,'$1 − ').replace(/-(?=\d)/g,'−')
.replace(/n = 1,2,3,\.\.\. \./g,'n = 1, 2, 3, … .')
.replace(/−13.6 eV times n²/g,'−13.6 n² eV').replace(/γ m(?=[cv(])/g,'γm').replace(/γmv(?=[a-z])/g,'γ mv')
.replace(/γmc² with/g,'γmc² with').replace(/m v²/g,'mv²').replace(/i ℏ/g,'iℏ').replace(/n ℏ/g,'nℏ').replace(/\bn h(?=[²/])/g,'nh').replace(/p c =/g,'pc =')
.replace(/cos\(θ\)/g,'cos θ').replace(/1−cos/g,'1 − cos').replace(/1-cos/g,'1 − cos')
}
const result=raw.replace(/"(prompt|t|tag|why|explain)": "([^"]*)"/g,(_,k,v)=>'"'+k+'": '+JSON.stringify(clean(v)));
const a=JSON.parse(result);
a[35].options[2].t = "It decreases in proportion to the position uncertainty";
a[35].options[2].tag = "Reversed the relationship";
a[35].options[2].why = "The minimum momentum uncertainty is inversely proportional to the position uncertainty.";
a[35].options[3].why = "The minimum depends on Δx. Halving Δx doubles the minimum value of Δp.";
a[53].options.forEach((o,i)=>o.t=["Δλ = h(1 − cos θ)/(mₑc)","Δλ = h(1 + cos θ)/(mₑc)","Δλ = mₑc(1 − cos θ)/h","Δλ = h cos θ/(mₑc)"][i]);
a[53].explain="The Compton shift is Δλ = h(1 − cos θ)/(mₑc). It follows from conservation of energy and momentum in a collision between a photon and an electron.";
const final=result.replace(/′s\b/g,"'s").replace(/φ-hf/g,"φ − hf").replace("with n = 1, 2, 3, … .","where n is a positive integer.").replace(/\{"t": .*?\}(?=,?$)/gm,(()=>{let j=0;return ()=>JSON.stringify(a.flatMap(q=>q.options)[j++]).replace(/":"/g,'": "').replace(/":true/g,'": true').replace(/","/g,'", "').replace(/′s\b/g,"'s").replace(/φ-hf/g,"φ − hf")})()).replace(JSON.parse(result)[53].explain,a[53].explain);
const parsed=JSON.parse(final);
const schema=qs=>qs.map(({prompt,options,explain,...rest})=>({...rest,options:options.map(o=>[Object.keys(o),!!o.ok])}));
require('assert').deepStrictEqual(schema(parsed),schema(JSON.parse(raw)));
require('assert')(!/[\^_*]|sqrt|gamma|hbar|lambda|Delta |Psi|>=|<=|′s/.test(final));
fs.writeFileSync(file,final);
console.log(parsed.length,parsed.flatMap(q=>q.options).length);
