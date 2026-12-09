import { cloudFurniture } from "@/system/server/cloud-catalog";
import type { ReferenceItemData } from "@/system/references/reference-types";

export type FurnitureCategory = ReferenceItemData & {
  images: string[];
};

export async function getFurnitureCategories():Promise<FurnitureCategory[]>{return cloudFurniture();}
export async function getFurnitureCategory(slug:string):Promise<FurnitureCategory|undefined>{return (await cloudFurniture()).find(c=>c.slug===slug);}
