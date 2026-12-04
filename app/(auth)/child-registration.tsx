import { useState } from "react";

import { StyleSheet, View } from "react-native";

import { AuthShell } from "../../components/auth/AuthShell";
import { EscalatedToMeBanner } from "../../components/dashboard/EscalatedToMeBanner";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ChoiceCard } from "../../components/ui/ChoiceCard";
import { Field } from "../../components/ui/Field";
import { Notice } from "../../components/ui/Notice";
import { Text } from "../../components/ui/Text";
import { space } from "../../theme/tokens";

import {
  useRouter,
} from "expo-router";

import {
  Ionicons,
} from "@expo/vector-icons";

import { useAuthStore } from "../../store/authStore";
import { selectChild } from "../../hooks/useSelectedChild";
import { canAddChild, FREE_CHILD_LIMIT, isChildLimitError, showChildLimitNotice } from "../../lib/childPlan";

import {
  completeChildRegistration,
  type TrackingSource,
} from "../../services/childOnboardingService";




const relationships = [
  "Mother",
  "Father",
  "Guardian",
  "Grandparent",
  "Sibling",
  "Other",
];





const trackingOptions:
Array<{
  value:TrackingSource;
  title:string;
  description:string;
  icon:keyof typeof Ionicons.glyphMap;
}>
=
[
  {
    value:"smartwatch",
    title:"Smartwatch Only",
    description:
      "Uses the child's registered SafeTrack smartwatch for location tracking.",
    icon:"watch-outline",
  },


  {
    value:"mobile",
    title:"Mobile Only",
    description:
      "Uses the child's registered mobile device for location tracking.",
    icon:"phone-portrait-outline",
  },


  {
    value:"both",
    title:"Smartwatch + Mobile",
    description:
      "Smartwatch remains the primary device with mobile as additional source.",
    icon:"git-compare-outline",
  },

];








export default function ChildRegistrationScreen(){


const router = useRouter();

const logout = useAuthStore((state) => state.logout);

// A guardian who already has a child is adding another one (from the
// "Add child" chip or Profile): no step counter, and Cancel instead of Log out.
const existingChildren = useAuthStore((state) => state.linkedChildren);
const adding = existingChildren.length > 0;

const cancelAdding = () => {
  router.replace("/(app)/home");
};

// Free plan: at most two child profiles. Opened another way at the limit
// (or refused by the server), show the subscription notice instead.
const atLimit = adding && !canAddChild(existingChildren.length);

// A new guardian can stop here and register the child later (before
// 2026-11-13 this screen had no way out).
const logOut = async () => {
  await logout();
  router.replace("/(auth)/login");
};



const [fullName,setFullName] =
useState("");



const [age,setAge] =
useState("");



const [relationship,setRelationship] =
useState("Guardian");



const [trackingSource,setTrackingSource] =
useState<TrackingSource>("smartwatch");



const [watchId,setWatchId] =
useState("");



const [loading,setLoading] =
useState(false);



const [error,setError] =
useState<string|null>(null);







async function registerChild(){


setError(null);

if(atLimit){
showChildLimitNotice(router);
return;
}



const childAge =
Number(age);




if(fullName.trim().length < 2){

setError(
"Enter child's full name."
);

return;

}




if(
!Number.isInteger(childAge)
||
childAge < 6
||
childAge > 15
){

setError(
"Child age must be between 6 and 15 years old."
);

return;

}





if(
trackingSource !== "mobile"
&&
watchId.trim().length === 0
){

setError(
"Smartwatch ID is required for smartwatch tracking."
);

return;

}






try{


setLoading(true);



const result =
await completeChildRegistration({

fullName:
fullName.trim(),


age:
childAge,


relationship,


trackingSource,


watchId:
trackingSource === "mobile"
?
undefined
:
watchId.trim().toUpperCase(),

});


// Show the new child everywhere at once (Home, Location, chips).
await useAuthStore.getState().refreshLinkedChildren().catch(() => undefined);
selectChild(result.child.id);


router.push({

pathname:
"/(app)/connection-code",


params:{

childId:
result.child.id,


// A phone-only child gets a child phone code, not a watch code.
device:
trackingSource === "mobile"
?
"phone"
:
"watch",


watchId:
trackingSource === "mobile"
?
""
:
watchId.trim().toUpperCase(),

},


});



}
catch(err){


if(isChildLimitError(err)){
showChildLimitNotice(router);
setError(`The free plan supports up to ${FREE_CHILD_LIMIT} child profiles.`);
}else{
setError(

err instanceof Error
?
err.message
:
"Unable to register child."

);
}


}
finally{


setLoading(false);


}



}









return (
  <AuthShell
    compact
    step={adding ? undefined : { current: 2, total: 2 }}
    // Adding another child: a back arrow returns to the Guardian dashboard.
    back={adding}
    backHref="/(app)/home"
    eyebrow={adding ? "Add a child" : "Guardian setup"}
    title={adding ? "Register another child" : "Register your child"}
    subtitle={
      adding
        ? "Each child has their own device and safe zones. Switch between children from Home or Location."
        : "Add your child's details and choose how SafeTrack follows their location."
    }
  >
    {/* A guardian with no child of their own can still be another family's emergency contact. */}
    <EscalatedToMeBanner />
    {atLimit ? (
      <Notice tone="warning" title="Child limit reached">
        {`The free plan supports up to ${FREE_CHILD_LIMIT} child profiles. Upgrade your plan to monitor more children.`}
      </Notice>
    ) : null}
    {atLimit ? <Button label="View plans" icon="star-outline" variant="forest" onPress={() => router.push("/(app)/plans")} /> : null}

    <View style={styles.section}>
      <Text variant="legend">Child information</Text>
      <View style={styles.fieldRow}>
        <View style={styles.nameField}>
          <Field label="Full name" icon="person-outline" value={fullName} onChangeText={setFullName} placeholder="Child's full name" autoCapitalize="words" />
        </View>
        <View style={styles.ageField}>
          <Field label="Age" icon="calendar-outline" value={age} onChangeText={setAge} keyboardType="number-pad" placeholder="6–15" maxLength={2} />
        </View>
      </View>
      <Text variant="caption">SafeTrack is for children aged 6 to 15.</Text>
    </View>

    <View style={styles.section}>
      <Text variant="label">Your relationship</Text>
      <View style={styles.wrap}>
        {relationships.map((item) => (
          <Chip key={item} label={item} selected={relationship === item} onPress={() => setRelationship(item)} />
        ))}
      </View>
    </View>

    <View style={styles.section} accessibilityRole="radiogroup">
      <Text variant="legend">Tracking source</Text>
      {trackingOptions.map((item) => (
        <ChoiceCard
          key={item.value}
          title={item.title}
          description={item.description}
          icon={item.icon}
          selected={trackingSource === item.value}
          onPress={() => setTrackingSource(item.value)}
        />
      ))}
    </View>

    {trackingSource !== "mobile" ? (
      <Field
        label="Registered watch ID"
        icon="watch-outline"
        value={watchId}
        onChangeText={setWatchId}
        autoCapitalize="characters"
        autoCorrect={false}
        placeholder="ST-WATCH-XXXXXXXX"
        hint={`Shown as "Watch ID" on the watch's SafeTrack connect screen.`}
      />
    ) : null}

    {error ? <Notice tone="error">{error}</Notice> : null}

    <Button label={loading ? "Registering…" : "Register child"} iconRight="arrow-forward" size="lg" loading={loading} onPress={() => void registerChild()} />
    {adding ? (
      <Button label="Cancel" variant="ghost" onPress={cancelAdding} />
    ) : (
      <Button label="Not now? Log out" variant="ghost" onPress={() => void logOut()} />
    )}
  </AuthShell>
);
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  fieldRow: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  nameField: { flex: 1, minWidth: 200 },
  ageField: { width: 110 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
